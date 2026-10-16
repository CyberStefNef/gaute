import http from 'node:http';import {cheapest} from '../../src/lib/domain';import {conditionLabel} from '../../src/lib/copy';import {readFileSync,mkdirSync} from 'node:fs';import path from 'node:path';import {QueueDatabase} from './queue-db';
const dir=process.env.QUEUE_DATA_DIR||path.resolve('data');mkdirSync(dir,{recursive:true});const queues=new QueueDatabase(path.join(dir,'shared-queues.sqlite'));const limit=new Map<string,{start:number;count:number}>();
const publicState=(state:ReturnType<QueueDatabase['get']>)=>state?{...state,items:state.items.map(x=>({...x,displayCondition:conditionLabel(x.condition)}))}:null;
const server=http.createServer(async(req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
 const url=new URL(req.url||'/','http://localhost');const json=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
 if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
 if(url.pathname==='/health'){json(200,{ok:true,storage:'laptop-sqlite',signupRequired:false});return;}
 if(req.method==='GET'&&(url.pathname==='/'||url.pathname==='/join')){res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'");res.end(readFileSync(path.resolve('server/cloud/queue-page.html')));return;}
 if(req.method==='GET'&&url.pathname==='/api/catalogue'){const c=JSON.parse(readFileSync('src/data/catalogue.json','utf8'));const now=new Date();c.venues=c.venues.map((v:Parameters<typeof cheapest>[0])=>{const best=cheapest(v,now);return {...v,offers:best?[{...best,displayCondition:conditionLabel(best.condition)}]:[]};});json(200,c);return;}
 try{
  if(req.method==='POST'&&url.pathname==='/api/queues'){const ip=req.headers['x-forwarded-for']?.toString().split(',')[0]||req.socket.remoteAddress||'unknown',now=Date.now();let bucket=limit.get(ip);if(!bucket||now-bucket.start>3600000){bucket={start:now,count:0};limit.set(ip,bucket);}if(++bucket.count>12){json(429,{error:'Too many new queues. Try again later.'});return;}json(201,queues.create());return;}
  if(url.pathname==='/api/queue'){
   const token=(req.headers.authorization||'').replace(/^Bearer /,'');if(!/^[A-Za-z0-9_-]{43}$/.test(token)){json(401,{error:'Invite required'});return;}
   if(req.method==='GET'){const state=queues.get(token);json(state?200:404,publicState(state)||{error:'Queue not found'});return;}
   if(req.method==='POST'){let raw='';for await(const chunk of req){raw+=chunk.toString();if(Buffer.byteLength(raw)>65536){json(413,{error:'Too many changes in one request'});return;}}const body=JSON.parse(raw);if(!Array.isArray(body.operations)){json(400,{error:'Changes required'});return;}const state=queues.apply(token,body.operations);json(state?200:404,publicState(state)||{error:'Queue not found'});return;}
  }json(404,{error:'Not found'});
 }catch(e){json(400,{error:e instanceof Error?e.message:'Invalid request'});}
});server.listen(Number(process.env.QUEUE_PORT||4784),'127.0.0.1',()=>console.log('Shared queue server listening on localhost:'+Number(process.env.QUEUE_PORT||4784)));
