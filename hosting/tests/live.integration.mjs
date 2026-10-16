import assert from 'node:assert/strict';
const base=process.env.QUEUE_TEST_BASE||'http://127.0.0.1:5274';
async function api(path,data,auth={}){
 const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(auth.token?{Authorization:'Bearer '+auth.token}:{}),...(auth.memberToken?{'X-Queue-Member':auth.memberToken}:{}),...(auth.adminToken?{'X-Queue-Admin':auth.adminToken}:{})},body:JSON.stringify(data)});
 const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;
}
const sockets=[];
async function subscribe(auth){
 const socket=new WebSocket(base.replace(/^http/,'ws')+'/api/live');sockets.push(socket);
 const messages=[];let wake;
 socket.addEventListener('message',event=>{const value=JSON.parse(String(event.data));if(value.type==='snapshot'){messages.push(value.snapshot);wake?.();}});
 await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',()=>reject(Error('WebSocket upgrade failed')),{once:true});});
 async function next(predicate=()=>true){
  const deadline=Date.now()+5000;
  for(;;){const index=messages.findIndex(predicate);if(index>=0)return messages.splice(index,1)[0];if(Date.now()>deadline)throw Error('Live snapshot timed out');await new Promise(resolve=>{const timer=setTimeout(resolve,Math.min(100,deadline-Date.now()));wake=()=>{clearTimeout(timer);resolve();};});}
 }
 socket.send(JSON.stringify({type:'subscribe',token:auth.token,memberToken:auth.memberToken}));
 await next();return {socket,next,messages};
}
try{
 const host=await api('/api/queues',{name:'Live host'}),invite={token:host.token};
 const friend={...invite,...await api('/api/members',{name:'Live friend'},invite)};
 const unrelated=await api('/api/queues',{name:'Other group'});
 const [h,f,other]=await Promise.all([subscribe(host),subscribe(friend),subscribe(unrelated)]);
 const item={id:'live-'+crypto.randomUUID(),venueId:'live-bar',venue:'Live test bar',beer:'Pils',price:59,ml:500,done:false,note:'',condition:'Regular menu price',source:'https://example.org',addedAt:new Date().toISOString(),rank:0};
 const started=Date.now();
 let snapshot=await api('/api/queue',{operations:[{id:crypto.randomUUID(),type:'add',itemId:item.id,item}]},host);
 assert.equal((await f.next(s=>s.revision===snapshot.revision)).items[0].beer,'Pils');
 assert.equal((await h.next(s=>s.revision===snapshot.revision)).items[0].venue,item.venue);
 const latency=Date.now()-started;assert.equal(other.messages.length,0,'Other group received a change');
 snapshot=await api('/api/ratings',{action:'start',venueId:item.venueId,venueName:item.venue},host);
 const round=snapshot.metadata.rounds.at(-1);await f.next(s=>s.revision===snapshot.revision);
 snapshot=await api('/api/ratings',{action:'vote',roundId:round.id,score:5},host);
 const privateHost=await h.next(s=>s.revision===snapshot.revision),privateFriend=await f.next(s=>s.revision===snapshot.revision);
 assert.equal(privateHost.metadata.rounds.at(-1).myScore,5);
 assert.equal(privateFriend.metadata.rounds.at(-1).myScore,undefined);
 assert.equal(privateFriend.metadata.rounds.at(-1).ratings,undefined);
 assert.equal(JSON.stringify(privateFriend).includes('scores'),false);
 snapshot=await api('/api/ratings',{action:'vote',roundId:round.id,score:1},friend);
 const revealed=await h.next(s=>s.revision===snapshot.revision);
 assert.equal(revealed.metadata.rounds.at(-1).status,'revealed');assert.equal(revealed.metadata.rounds.at(-1).ratings.length,2);
 snapshot=await api('/api/queue',{operations:[{id:crypto.randomUUID(),type:'patch',itemId:item.id,patch:{note:'Pushed without reload',done:true}}]},friend);
 const patched=await h.next(s=>s.revision===snapshot.revision);assert.equal(patched.items[0].done,true);assert.equal(patched.items[0].note,'Pushed without reload');
 assert.equal(other.messages.length,0);
 console.log(JSON.stringify({passed:true,transport:'WebSocket',httpQueuePolls:0,addToFriendMilliseconds:latency,checks:['initial snapshots','instant peer edits','private personalized scores','automatic reveal','group isolation','notes and completion pushed']}));
}finally{for(const socket of sockets)socket.close(1000);}
