import {DurableObject} from 'cloudflare:workers';
import {CloudQueue,bearer,identities,body,handle,json,noContent} from './queue';

type Subscriber={token:string;memberToken?:string};
const validToken=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);

// One coordinator for this personal app. D1 remains the canonical SQLite store;
// the object only fans committed changes out to connected group members.
export class QueueLive extends DurableObject<Cloudflare.Env>{
  private queue(){if(!this.env.DB)throw Error('D1 binding missing');return new CloudQueue(this.env.DB);}
  async fetch(request:Request):Promise<Response>{
    const path=new URL(request.url).pathname;
    if(path==='/api/live'){
      if(request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket required',{status:426});
      const connected=this.ctx.getWebSockets();
      if(connected.length>=512||connected.filter(socket=>!socket.deserializeAttachment()?.token).length>=32)return new Response('Live connection limit reached',{status:503});
      const [client,server]=Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      setTimeout(()=>{try{if(!server.deserializeAttachment()?.token)server.close(1008,'Subscribe first');}catch{}},10000);
      // Authentication is sent in the first message, never in a URL or log.
      server.serializeAttachment({});
      return new Response(null,{status:101,webSocket:client});
    }
    return handle(async()=>{
      if(request.method==='OPTIONS')return noContent();
      const token=bearer(request),auth=identities(request),queue=this.queue();
      if(request.method==='GET'&&path==='/api/queue')return json(await queue.get(token,auth));
      if(request.method!=='POST')return json({error:'Method not allowed'},405);
      const input=await body(request,path==='/api/routes'?262144:65536);
      let result:unknown;
      if(path==='/api/queue')result=await queue.apply(token,input.operations,auth);
      else if(path==='/api/members')result=await queue.member(token,input,auth);
      else if(path==='/api/ratings')result=await queue.ratings(token,input,auth);
      else if(path==='/api/routes')result=await queue.routes(token,input,auth);
      else return json({error:'Not found'},404);
      await this.broadcast(token);
      return json(result);
    });
  }
  async webSocketMessage(socket:WebSocket,message:string|ArrayBuffer){
    try{
      if(typeof message!=='string'||message.length>4096)throw Error('Invalid live message');
      const data=JSON.parse(message),existing=socket.deserializeAttachment() as Partial<Subscriber>;
      if(data.type==='ping'&&existing?.token){socket.send(JSON.stringify({type:'pong'}));return;}
      if(data.type!=='subscribe'||!validToken(data.token)||(data.memberToken!==undefined&&!validToken(data.memberToken)))throw Error('Invalid live subscription');
      const subscriber:Subscriber={token:data.token,...(data.memberToken?{memberToken:data.memberToken}:{})};
      const snapshot=await this.queue().get(subscriber.token,subscriber);
      socket.serializeAttachment(subscriber);
      socket.send(JSON.stringify({type:'snapshot',snapshot}));
    }catch{
      socket.send(JSON.stringify({type:'error',message:'Live queue unavailable. Reconnect to retry.'}));
      socket.close(1008,'Invalid live session');
    }
  }
  async broadcast(token:string){
    const queue=this.queue();
    const recipients=new Map<string,WebSocket[]>();
    // Project each member separately: unrevealed votes must never be shared.
    for(const socket of this.ctx.getWebSockets()){
      const subscriber=socket.deserializeAttachment() as Subscriber|undefined;
      if(subscriber?.token!==token)continue;
      const key=subscriber.memberToken||'';recipients.set(key,[...(recipients.get(key)||[]),socket]);
    }
    for(const [memberToken,sockets] of recipients){
      try{
        const frame=JSON.stringify({type:'snapshot',snapshot:await queue.get(token,{memberToken:memberToken||undefined})});
        for(const socket of sockets)try{socket.send(frame);}catch{}
      }catch{for(const socket of sockets)try{socket.close(1011,'Reconnect to restore live queue');}catch{}}
    }
  }
  webSocketClose(socket:WebSocket,code:number){try{socket.close(code===1005?1000:code);}catch{}}
  webSocketError(socket:WebSocket){try{socket.close(1011,'Reconnect to restore live queue');}catch{}}
}
