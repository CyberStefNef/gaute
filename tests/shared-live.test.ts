import test from 'node:test';
import assert from 'node:assert/strict';
import {SharedQueueSync,joinParameters,type LiveSocket,type SharedQueueDependencies} from '../src/lib/shared-queue';
import {SHARED_BASE_URL,applyOperations,type QueueSnapshot,type SharedSession,type SharedItem} from '../src/lib/shared-protocol';
import type {PlannedBeer} from '../src/lib/domain';

const token='t'.repeat(43),memberToken='m'.repeat(43),adminToken='a'.repeat(43);
const beer:SharedItem={id:'beer',venueId:'bar',venue:'Bar',beer:'Lager',price:59,ml:500,done:false,note:'',condition:'Regular',source:'https://bar.test',addedAt:'2026-10-16',rank:0};
const snapshot=(revision=1,items=[beer]):QueueSnapshot=>({revision,items});
const session=():SharedSession=>({token,memberToken,adminToken,memberId:'host',memberName:'Gaute',baseUrl:SHARED_BASE_URL,installationId:'device',snapshot:snapshot(),outbox:[]});
const settle=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
const deferred=<T,>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};};
class Socket implements LiveSocket{
 onopen:(()=>void)|null=null;onclose:(()=>void)|null=null;onerror:(()=>void)|null=null;onmessage:((event:{data:unknown})=>void)|null=null;
 sent:string[]=[];closed=false;
 constructor(readonly url:string){}
 send(data:string){this.sent.push(data);}
 close(){this.closed=true;}
 open(){this.onopen?.();}
 frame(value:unknown){this.onmessage?.({data:JSON.stringify(value)});}
 drop(){this.onclose?.();}
}
function harness(initial:SharedSession|null=session()){
 const state=new Map<string,unknown>([['sharedSession',initial]]),legacy=new Map<string,string>(),sockets:Socket[]=[],plans:(PlannedBeer[]|null)[]=[],statuses:string[]=[];
 type Timer=ReturnType<typeof setTimeout>;
 const timers=new Map<Timer,{due:number;callback:()=>void}>();let now=0,ids=0;
 const requests:{url:string;input?:RequestInit}[]=[];
 let handler=async(_url:string,input?:RequestInit)=>{const s=state.get('sharedSession') as SharedSession|null;return s?.snapshot||snapshot();};
 const deps:SharedQueueDependencies={
  readState:async<T,>(key:string)=>(structuredClone(state.get(key))??null) as T|null,
  writeState:async(key,value)=>{state.set(key,structuredClone(value));},
  fetch:(async(url,input)=>{requests.push({url:String(url),input});return Response.json(await handler(String(url),input));}) as typeof fetch,
  socket:url=>{const socket=new Socket(url);sockets.push(socket);return socket;},
  later:(callback,delay)=>{const id=++ids as unknown as Timer;timers.set(id,{due:now+delay,callback});return id;},
  cancel:timer=>{timers.delete(timer);},random:()=>0.5,
  legacyStorage:()=>({getItem:key=>legacy.get(key)??null,setItem:(key,value)=>{legacy.set(key,value);}}),
 };
 const sync=new SharedQueueSync(plan=>{plans.push(plan);statuses.push(sync.status);},deps);
 return {sync,state,legacy,sockets,plans,statuses,requests,timers,deps,
  handle:(next:typeof handler)=>{handler=next;},
  async start(){await sync.hydrate();sync.setActive(true);await settle();sockets.at(-1)!.open();sockets.at(-1)!.frame({type:'snapshot',snapshot:sync.session!.snapshot});await settle();},
  async advance(ms:number){const end=now+ms;while(true){const next=[...timers].filter(([,timer])=>timer.due<=end).sort((a,b)=>a[1].due-b[1].due)[0];if(!next)break;now=next[1].due;timers.delete(next[0]);next[1].callback();await settle();}now=end;await settle();},
 };
}

test('live snapshots update every message, guard old revisions and heartbeat without polling or syncing flashes',async()=>{
 const h=harness();await h.start();const ws=h.sockets[0];
 assert.equal(ws.url,'wss://gautesbeercorner.stef-mue02.chatgpt.site/api/live');
 assert.deepEqual(JSON.parse(ws.sent[0]),{type:'subscribe',token,memberToken});
 assert.ok(!ws.url.includes(token));assert.ok(!ws.sent.join('').includes(adminToken));
 ws.frame({type:'snapshot',snapshot:snapshot(3,[{...beer,note:'Friend changed this'}])});
 ws.frame({type:'snapshot',snapshot:snapshot(4,[{...beer,done:true,note:'Next change'}])});
 ws.frame({type:'snapshot',snapshot:snapshot(2)});await settle();
 assert.equal(h.plans.at(-1)?.[0].note,'Next change');assert.equal(h.plans.at(-1)?.[0].done,true);
 const requests=h.requests.length,states=h.statuses.length;
 for(let i=0;i<4;i++){await h.advance(25000);assert.deepEqual(JSON.parse(ws.sent.at(-1)!),{type:'ping'});ws.frame({type:'pong'});}
 assert.equal(h.requests.length,requests,'idle connection does not GET the queue');
 assert.ok(h.statuses.slice(states).every(s=>s==='synced'));
 h.sync.setActive(false);assert.equal(h.timers.size,0);assert.equal(ws.closed,true);
});

test('a slow POST acknowledges only its batch without rolling back newer push or a second optimistic edit',async()=>{
 const h=harness();await h.start();const first=deferred<QueueSnapshot>(),second=deferred<QueueSnapshot>();let posts=0;
 h.handle(async(_url,input)=>{if(input?.method==='POST')return ++posts===1?first.promise:second.promise;return snapshot(1);});
 h.sync.patch('beer',{note:'Local note'});await settle();assert.equal(posts,1);
 h.sync.patch('beer',{done:true});await settle();
 h.sockets[0].frame({type:'snapshot',snapshot:snapshot(5,[{...beer,note:'Local note',price:65}])});
 first.resolve(snapshot(2,[{...beer,note:'Local note'}]));await settle();
 assert.equal(h.sync.pending,1);assert.equal(posts,2);
 assert.equal(h.plans.at(-1)?.[0].price,65);assert.equal(h.plans.at(-1)?.[0].done,true);
 second.resolve(snapshot(6,[{...beer,note:'Local note',price:65,done:true}]));await settle();
 assert.equal(h.sync.pending,0);assert.equal(h.sync.session?.snapshot.revision,6);
 assert.equal((h.state.get('sharedSession') as SharedSession).outbox.length,0);
 h.sync.setActive(false);
});

test('same-revision recovery HTTP cannot overwrite a later personalized live projection',async()=>{
 const h=harness(),response=deferred<QueueSnapshot>();h.handle(async()=>response.promise);
 await h.sync.hydrate();h.sync.setActive(true);await settle();h.sockets[0].open();
 const newer={...snapshot(2),metadata:{members:[{id:'host',name:'Renamed'}],adminMemberId:'host',rounds:[],routes:[]}};
 h.sockets[0].frame({type:'snapshot',snapshot:newer});response.resolve({...newer,metadata:{...newer.metadata,members:[{id:'host',name:'Old'}]}});await settle();
 assert.equal(h.sync.session?.snapshot.metadata?.members[0].name,'Renamed');h.sync.setActive(false);
});

test('persisted optimistic outbox retries on reconnect with bounded backoff and stops in background',async()=>{
 const initial=session();initial.outbox=[{id:'saved-edit',itemId:'beer',type:'patch',patch:{note:'Offline note'}}];
 const h=harness(initial);let fail=true,server=snapshot();
 h.handle(async(_url,input)=>{if(fail)throw new TypeError('offline');if(input?.method==='POST'){const ops=JSON.parse(input.body as string).operations;server={...applyOperations(server,ops),revision:server.revision+1};}return server;});
 await h.sync.hydrate();assert.equal(h.plans.at(-1)?.[0].note,'Offline note');
 h.sync.setActive(true);await settle();assert.equal(h.sync.pending,1);assert.equal(h.sync.status,'offline');
 assert.equal(h.sockets.length,1);await h.advance(899);assert.equal(h.sockets.length,1);
 await h.advance(1);assert.equal(h.sockets.length,2);await h.advance(1799);assert.equal(h.sockets.length,2);
 h.sync.setActive(false);const count=h.sockets.length;await h.advance(60000);assert.equal(h.sockets.length,count);assert.equal(h.timers.size,0);
 fail=false;h.sync.setActive(true);await settle();const ws=h.sockets.at(-1)!;ws.open();ws.frame({type:'snapshot',snapshot:server});await settle();
 assert.equal(h.sync.pending,0);assert.equal(h.sync.session?.snapshot.items[0].note,'Offline note');assert.equal(h.sync.status,'synced');
 h.sync.setActive(false);
});

test('lost heartbeat reconnects once, ignores stale socket events and leaves no timers after leave',async()=>{
 const h=harness();await h.start();const old=h.sockets[0],lateMessage=old.onmessage!;
 await h.advance(35000);assert.equal(old.closed,true);assert.equal(h.sync.status,'offline');
 await h.advance(900);assert.equal(h.sockets.length,2);h.sockets[1].open();h.sockets[1].frame({type:'snapshot',snapshot:snapshot(7,[{...beer,note:'Recovered'}])});await settle();
 lateMessage({data:JSON.stringify({type:'snapshot',snapshot:snapshot(99)})});assert.equal(h.sync.session?.snapshot.revision,7);
 await h.sync.leave();assert.equal(h.timers.size,0);assert.equal(h.sync.status,'personal');assert.ok(h.sockets.every(ws=>ws.closed));
});

test('legacy hosted identity and unsent edits migrate without leaking creator/member capabilities in invite URLs',async()=>{
 const h=harness(null),oldState={...snapshot(),metadata:{members:[{id:'host',name:'Original host'}],adminMemberId:'host',rounds:[],routes:[]}};
 const op={id:'old-browser-edit',itemId:'beer',type:'patch',patch:{note:'Saved in the old page'}};
 h.legacy.set('beer-cloud:'+token,JSON.stringify({state:oldState,outbox:[op],memberToken,adminToken,memberId:'host'}));
 h.handle(async(url,input)=>{
  const headers=input?.headers as Record<string,string>;
  assert.equal(headers['X-Queue-Member'],memberToken);assert.equal(headers['X-Queue-Admin'],adminToken);
  if(url.endsWith('/api/members')){assert.equal(JSON.parse(input?.body as string).name,'Original host');return {memberToken,memberId:'host',snapshot:oldState} as unknown as QueueSnapshot;}
  return {...applyOperations(oldState,JSON.parse(input?.body as string).operations),revision:2};
 });
 await h.sync.hydrate();h.sync.setActive(true);await h.sync.join(token);await settle();
 assert.equal(h.sync.session?.adminToken,adminToken);assert.equal(h.sync.session?.memberId,'host');assert.equal(h.sync.session?.memberName,'Original host');
 assert.equal(h.sync.pending,0);assert.equal(h.plans.at(-1)?.[0].note,'Saved in the old page');
 assert.deepEqual(JSON.parse(h.legacy.get('beer-cloud:'+token)!).outbox,[]);
 assert.equal(h.sync.shareUrl,SHARED_BASE_URL+'/join#session='+token);assert.ok(!h.sync.shareUrl.includes(memberToken));assert.ok(!h.sync.shareUrl.includes(adminToken));
 h.sockets[0].open();assert.deepEqual(JSON.parse(h.sockets[0].sent[0]),{type:'subscribe',token,memberToken});h.sync.setActive(false);
});

test('web invitation fragments and native Router parameters preserve only group and saved-route parameters',()=>{
 assert.deepEqual(joinParameters({},'#session='+token+'&route=route%2Fone&adminToken=never'),{session:token,route:'route/one'});
 assert.deepEqual(joinParameters({session:token,route:'native'}),{session:token,route:'native'});
 assert.deepEqual(joinParameters({'#':'session='+token+'&route=router-fragment'}),{session:token,route:'router-fragment'});
});

test('background cancels an in-flight flush and foreground retries the same durable operation',async()=>{
 const h=harness();await h.start();let canceled=false;
 h.handle(async(_url,input)=>new Promise<QueueSnapshot>((_resolve,reject)=>{input?.signal?.addEventListener('abort',()=>{canceled=true;reject(new Error('Request aborted'));});}));
 h.sync.patch('beer',{note:'Keep this through suspension'});await settle();
 const id=h.sync.session!.outbox[0].id;h.sync.setActive(false);await settle();
 assert.equal(canceled,true);assert.equal(h.timers.size,0);assert.equal(h.sync.pending,1);
 assert.equal((h.state.get('sharedSession') as SharedSession).outbox[0].id,id);
 h.handle(async(_url,input)=>({...applyOperations(snapshot(),JSON.parse(input?.body as string).operations),revision:2}));
 h.sync.setActive(true);await settle();assert.equal(h.sync.pending,0);assert.equal(h.plans.at(-1)?.[0].note,'Keep this through suspension');
 h.sync.setActive(false);
});

test('identity changes replace the subscription and repeated failures back off without exceeding 30 seconds',async()=>{
 const h=harness();await h.start();const rotated='r'.repeat(43),old=h.sockets[0];
 h.handle(async(url)=>url.endsWith('/api/members')?{memberToken:rotated,memberId:'host',snapshot:snapshot(2)} as unknown as QueueSnapshot:snapshot(2));
 await h.sync.renameMember('New name');await settle();assert.equal(old.closed,true);assert.equal(h.sockets.length,2);
 const ws=h.sockets[1];ws.open();assert.deepEqual(JSON.parse(ws.sent[0]),{type:'subscribe',token,memberToken:rotated});
 for(let attempt=0;attempt<8;attempt++){
  h.sockets.at(-1)!.drop();await settle();
  const retry=[...h.timers.values()].find(timer=>timer.due<Infinity)!;
  assert.ok(retry,'reconnection is scheduled');
  const count:number=h.sockets.length;
  await h.advance(Math.min(30000,1000*2**Math.min(attempt,5))*0.9);
  assert.equal(h.sockets.length,count+1);
 }
 h.sync.setActive(false);assert.equal(h.timers.size,0);
});


test('edits made while offline remain saved and report offline until the connection resumes',async()=>{
 const h=harness();await h.sync.hydrate();h.sync.patch('beer',{done:true});await settle();
 assert.equal(h.sync.status,'offline');assert.equal(h.sync.pending,1);assert.equal(h.requests.length,0);
 assert.equal((h.state.get('sharedSession') as SharedSession).outbox[0].patch?.done,true);
});


test('browser-style reload restores the active group and secrets without joining or renaming a second member',async()=>{
 const initial=session();initial.snapshot={...snapshot(),metadata:{members:[{id:'host',name:'Original host'},{id:'friend',name:'Friend'}],adminMemberId:'host',rounds:[],routes:[]}};
 const h=harness(initial);await h.start();h.sync.setActive(false);
 const restored=new SharedQueueSync(()=>{},h.deps);await restored.hydrate();restored.setActive(true);await settle();
 const requestCount=h.requests.length;await restored.join(token);await settle();
 assert.equal(h.requests.length,requestCount,'same persisted invitation needs no member registration');
 assert.equal(restored.session?.memberToken,memberToken);assert.equal(restored.session?.adminToken,adminToken);assert.equal(restored.session?.memberId,'host');assert.equal(restored.session?.memberName,'Original host');
 assert.deepEqual(restored.savedGroups,[{invite:SHARED_BASE_URL+'/join#session='+token,label:'Original host · Friend',memberName:'Original host',current:true}]);
 assert.deepEqual(Object.keys(restored.savedGroups[0]).sort(),['current','invite','label','memberName']);
 restored.setActive(false);await restored.leave();
 const reopened=new SharedQueueSync(()=>{},h.deps);await reopened.hydrate();assert.equal(reopened.session,null);assert.equal(reopened.savedGroups.length,1);assert.equal(reopened.savedGroups[0].current,false);
 h.handle(async(url,input)=>{
  assert.ok(url.endsWith('/api/members'));const headers=input?.headers as Record<string,string>;
  assert.equal(headers['X-Queue-Member'],memberToken);assert.equal(headers['X-Queue-Admin'],adminToken);
  assert.equal(JSON.parse(input?.body as string).name,'Original host');
  return {memberToken,memberId:'host',snapshot:initial.snapshot} as unknown as QueueSnapshot;
 });
 await reopened.join(reopened.savedGroups[0].invite);assert.equal((reopened.session as SharedSession|null)?.adminToken,adminToken);assert.equal(reopened.savedGroups[0].current,true);
 reopened.patch('beer',{note:'Saved before switching'});await settle();const before=reopened.session;
 await assert.rejects(()=>reopened.join('z'.repeat(43)),/pending changes/);assert.equal(reopened.session,before);assert.equal(reopened.pending,1);
});


test('saving from a stale browser tab retains a group saved by another tab after hydration',async()=>{
 const h=harness();await h.sync.hydrate();const other='o'.repeat(43),key=SHARED_BASE_URL+'#'+other;
 h.state.set('sharedGroupIdentities',{[key]:{memberToken:'p'.repeat(43),memberId:'other',memberName:'Other friend',label:'Other group'}});
 h.sync.patch('beer',{note:'Current tab edit'});await settle();
 const stored=h.state.get('sharedGroupIdentities') as Record<string,{memberToken:string}>;
 assert.equal(Object.keys(stored).length,2);assert.equal(stored[key].memberToken,'p'.repeat(43));
 const reloaded=new SharedQueueSync(()=>{},h.deps);await reloaded.hydrate();
 assert.equal(reloaded.savedGroups.length,2);assert.ok(reloaded.savedGroups.some(g=>g.invite.endsWith(other)&&g.label==='Other group'));
 assert.equal(reloaded.session?.memberToken,memberToken);assert.equal(reloaded.pending,1);
});
