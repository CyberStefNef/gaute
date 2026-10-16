import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync} from 'node:fs';import {CloudQueue,bearer} from '../lib/queue';import {queueStream} from '../lib/queue-stream';import {setImmediate as flush} from 'node:timers/promises';
function database(){const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../../drizzle/0000_easy_triton.sql',import.meta.url),'utf8'));
 class Statement{sql:string;args:unknown[]=[];constructor(sql:string){this.sql=sql;}bind(...args:unknown[]){this.args=args;return this;}execute(){const statement=sqlite.prepare(this.sql);if(/^SELECT/.test(this.sql))return {results:statement.all(...this.args as never[]),meta:{changes:0},success:true};return {results:[],meta:{changes:Number(statement.run(...this.args as never[]).changes)},success:true};}async run(){return this.execute();}async all(){return this.execute();}async first<T>(){return (this.execute().results[0]??null) as T|null;}}
 const d1={prepare:(sql:string)=>new Statement(sql),batch:async(statements:Statement[])=>{sqlite.exec('BEGIN');try{const result=statements.map(s=>s.execute());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}} as unknown as D1Database;
 return {queue:new CloudQueue(d1),sqlite,db:d1};}
const item={id:'beer',venueId:'bar',venue:'Bar',beer:'Pils',price:59,ml:500,done:false,note:'',condition:'Regular menu price',source:'https://example.org',addedAt:'2026-10-16',rank:0};
test('D1 CAS merges racing fields, retries idempotently and never resurrects a tombstone',async()=>{const {queue,sqlite}=database();try{const c=await queue.create('Gaute');await queue.apply(c.token,[{id:'add',itemId:item.id,type:'add',item}]);await Promise.all([queue.apply(c.token,[{id:'note',itemId:item.id,type:'patch',patch:{note:'Outside'}}]),queue.apply(c.token,[{id:'done',itemId:item.id,type:'patch',patch:{done:true}}])]);const merged=await queue.get(c.token);assert.equal(merged.items[0].note,'Outside');assert.equal(merged.items[0].done,true);const retry=await queue.apply(c.token,[{id:'note',itemId:item.id,type:'patch',patch:{note:'Outside'}}]);assert.equal(retry.revision,merged.revision);await queue.apply(c.token,[{id:'remove',itemId:item.id,type:'remove'}]);const stale=await queue.apply(c.token,[{id:'late',itemId:item.id,type:'patch',patch:{note:'late'}},{id:'retry-add',itemId:item.id,type:'add',item}]);assert.equal(stale.items[0].deleted,true);assert.equal(JSON.stringify(sqlite.prepare('SELECT * FROM shared_queues').all()).includes(c.token),false);}finally{sqlite.close();}});
test('private ratings remain redacted until everyone votes, including from the creator',async()=>{const {queue,sqlite}=database();try{const c=await queue.create('Gaute'),host={memberToken:c.memberToken,adminToken:c.adminToken};assert.equal(c.snapshot.metadata.members[0].name,'Gaute');const friend=await queue.member(c.token,{name:'Friend',installationId:'public-id'});const s=await queue.ratings(c.token,{action:'start',venueId:'bar',venueName:'Bar'},host);const round=s.metadata.rounds[0];const vote=await queue.ratings(c.token,{action:'vote',roundId:round.id,score:4},host);assert.equal(vote.metadata.rounds[0].myScore,4);assert.equal('ratings' in vote.metadata.rounds[0],false);assert.equal('ratings' in (await queue.get(c.token,host)).metadata.rounds[0],false);const stranger=await queue.member(c.token,{name:'Late guest',installationId:'public-id'});assert.notEqual(stranger.memberId,friend.memberId);assert.equal((await queue.get(c.token)).metadata.rounds[0].eligibleMemberIds.length,2);await assert.rejects(()=>queue.ratings(c.token,{action:'vote',roundId:round.id,score:5},{memberToken:stranger.memberToken}));const revealed=await queue.ratings(c.token,{action:'vote',roundId:round.id,score:2},{memberToken:friend.memberToken});assert.equal(revealed.metadata.rounds[0].status,'revealed');assert.deepEqual(revealed.metadata.rounds[0].ratings?.map(x=>x.score).sort(),[2,4]);assert.equal(JSON.stringify(revealed).includes('tokenHash'),false);}finally{sqlite.close();}});
test('only creator can force reveal; public member IDs cannot authenticate; malformed saved routes reject',async()=>{const {queue,sqlite}=database();try{const c=await queue.create(),member=await queue.member(c.token,{name:'Friend'}),s=await queue.ratings(c.token,{action:'start',venueId:'bar',venueName:'Bar'},{adminToken:c.adminToken}),id=s.metadata.rounds[0].id;await assert.rejects(()=>queue.ratings(c.token,{action:'reveal',roundId:id},{memberToken:member.memberToken}));await assert.rejects(()=>queue.member(c.token,{name:'Hijack',installationId:c.memberId},{memberToken:c.memberId}));const shown=await queue.ratings(c.token,{action:'reveal',roundId:id},{adminToken:c.adminToken});assert.equal(shown.metadata.rounds[0].status,'revealed');await assert.rejects(()=>queue.routes(c.token,{action:'save',id:'route',name:'Bad',plan:{}},{memberToken:c.memberToken}));assert.equal((await queue.get(c.token)).metadata.routes.length,0);}finally{sqlite.close();}});

test('bearer accepts only exact editor and view capability formats',()=>{
 const edit='a'.repeat(43),view='view.'+'a'.repeat(64)+'.'+'b'.repeat(43);
 for(const token of [edit,view])assert.equal(bearer(new Request('https://example.org',{headers:{Authorization:'Bearer '+token}})),token);
 for(const token of ['',edit+'.','view.'+'A'.repeat(64)+'.'+'b'.repeat(43),view+'.','view.'+'a'.repeat(63)+'.'+'b'.repeat(43)])assert.throws(()=>bearer(new Request('https://example.org',{headers:{Authorization:'Bearer '+token}})),{status:401});
});

test('view invites expose no editor credentials or private score and reject every mutation before payload or role checks',async()=>{
 const {queue,sqlite}=database();try{
  const c=await queue.create('Host'),auth={memberToken:c.memberToken,adminToken:c.adminToken};
  const friend=await queue.member(c.token,{name:'Friend'});
  await assert.rejects(()=>queue.viewShare(c.token),{status:403});
  const shared=await queue.viewShare(c.token,auth);assert.deepEqual(Object.keys(shared),['viewToken']);assert.match(shared.viewToken,/^view\.[a-f0-9]{64}\.[A-Za-z0-9_-]{43}$/);
  const round=(await queue.ratings(c.token,{action:'start',venueId:'bar',venueName:'Bar'},auth)).metadata.rounds[0];
  await queue.ratings(c.token,{action:'vote',roundId:round.id,score:4},auth);
  const view=await queue.get(shared.viewToken,auth);assert.equal(view.access,'view');assert.equal((await queue.get(c.token,auth)).access,'edit');assert.equal(view.metadata.rounds[0].myScore,undefined);assert.equal(view.metadata.rounds[0].ratings,undefined);
  for(const fn of [()=>queue.apply(shared.viewToken,null,auth),()=>queue.member(shared.viewToken,{name:''},auth),()=>queue.ratings(shared.viewToken,null,auth),()=>queue.routes(shared.viewToken,null,auth),()=>queue.presence(shared.viewToken,null,auth),()=>queue.viewShare(shared.viewToken,auth)])await assert.rejects(fn,{status:403});
  const serialized=JSON.stringify(view);for(const secret of [c.token,c.memberToken,c.adminToken,shared.viewToken,'viewTokenHash','tokenHash','admin_hash'])assert.equal(serialized.includes(secret),false);
  const stored=JSON.stringify(sqlite.prepare('SELECT * FROM shared_queues').all());assert.equal(stored.includes(shared.viewToken),false);assert.equal(stored.includes(c.token),false);
  const other=await queue.create();const forged=shared.viewToken.replace(await queue.resolveId(c.token),await queue.resolveId(other.token));await assert.rejects(()=>queue.get(forged),{status:403});
  const revision=(await queue.get(c.token)).revision;const next=await queue.viewShare(c.token,{memberToken:friend.memberToken});assert.equal(next.viewToken,shared.viewToken);assert.equal((await queue.get(c.token)).revision,revision);assert.equal((await queue.get(shared.viewToken)).access,'view');const repeated=await queue.viewShare(c.token,auth);assert.equal(repeated.viewToken,shared.viewToken);assert.equal((await queue.get(c.token)).revision,revision);
 }finally{sqlite.close();}
});

test('current bar requires membership and a live queue venue, derives its name, clears and does not start ratings',async()=>{
 const {queue,sqlite}=database();try{
  const c=await queue.create(),auth={memberToken:c.memberToken,adminToken:c.adminToken};
  await queue.apply(c.token,[{id:'add-current',itemId:item.id,type:'add',item}]);
  await assert.rejects(()=>queue.presence(c.token,{venueId:'bar'}),{status:403});
  for(const venueId of ['missing','',undefined])await assert.rejects(()=>queue.presence(c.token,{venueId},auth),{status:400});
  const current=await queue.presence(c.token,{venueId:'bar',venueName:'Forged name'},auth);assert.equal(current.metadata.currentVenueId,'bar');assert.equal(current.metadata.currentVenueName,'Bar');assert.equal(current.metadata.rounds.length,0);
  const shared=await queue.viewShare(c.token,auth);assert.equal((await queue.get(shared.viewToken)).metadata.currentVenueName,'Bar');
  const cleared=await queue.presence(c.token,{venueId:null},auth);assert.equal(cleared.metadata.currentVenueId,undefined);assert.equal(cleared.metadata.currentVenueName,undefined);assert.equal(cleared.metadata.rounds.length,0);
  await queue.presence(c.token,{venueId:'bar'},auth);
  const rating=await queue.ratings(c.token,{action:'start',venueId:'other-bar',venueName:'Retrospective bar'},auth);assert.equal(rating.metadata.currentVenueId,'bar');assert.equal(rating.metadata.currentVenueName,'Bar');assert.equal(rating.metadata.rounds[0].venueId,'other-bar');
  sqlite.prepare("UPDATE shared_queues SET metadata=json_remove(metadata,'$.currentVenueName') WHERE id=?").run(await queue.resolveId(c.token));assert.equal((await queue.get(c.token)).metadata.currentVenueName,'Bar');
  await queue.apply(c.token,[{id:'remove-current',itemId:item.id,type:'remove'}]);await assert.rejects(()=>queue.presence(c.token,{venueId:'bar'},auth),{status:400});
 }finally{sqlite.close();}
});

test('view SSE follows current-bar changes and remains valid after repeated sharing',async t=>{
 const {queue,sqlite,db}=database();t.mock.timers.enable({apis:['setInterval','setTimeout']});let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
 try{
  const c=await queue.create(),auth={memberToken:c.memberToken};await queue.apply(c.token,[{id:'sse-add',itemId:item.id,type:'add',item}]);const {viewToken}=await queue.viewShare(c.token,auth);
  const response=await queueStream(new Request('https://example.org/api/live',{headers:{Authorization:'Bearer '+viewToken}}),db);assert.equal(response.status,200);reader=response.body!.getReader();const decode=(bytes:Uint8Array)=>new TextDecoder().decode(bytes),snapshot=(bytes:Uint8Array)=>JSON.parse(decode(bytes).split('data: ')[1].trim());
  assert.match(decode((await reader.read()).value!),/: connected/);assert.equal(snapshot((await reader.read()).value!).access,'view');
  await queue.presence(c.token,{venueId:'bar'},auth);t.mock.timers.tick(1000);await flush();const current=snapshot((await reader.read()).value!);assert.equal(current.metadata.currentVenueName,'Bar');assert.equal(current.metadata.rounds.length,0);
  await queue.presence(c.token,{venueId:null},auth);t.mock.timers.tick(1000);await flush();assert.equal(snapshot((await reader.read()).value!).metadata.currentVenueName,undefined);
  const revision=(await queue.get(c.token)).revision;assert.equal((await queue.viewShare(c.token,auth)).viewToken,viewToken);assert.equal((await queue.get(c.token)).revision,revision);await queue.presence(c.token,{venueId:'bar'},auth);t.mock.timers.tick(1000);await flush();assert.equal(snapshot((await reader.read()).value!).metadata.currentVenueName,'Bar');
 }finally{await reader?.cancel().catch(()=>{});t.mock.timers.reset();sqlite.close();}
});

test('empty groups can meet and check in at a catalogue venue without adding a beer', async () => {
 const {sqlite,db}=database();
 const queue=new CloudQueue(db,id=>id==='catalogue-only'?{id,name:'Canonical venue name'}:undefined);
 try {
  const c=await queue.create('Host'),auth={memberToken:c.memberToken};
  const meeting=await queue.presence(c.token,{venueId:'catalogue-only',venueName:'Forged name'},auth);
  assert.equal(meeting.items.length,0);
  assert.equal(meeting.metadata.currentVenueName,'Canonical venue name');
  const checkIn=await queue.presence(c.token,{venueId:'catalogue-only',scope:'member'},auth);
  assert.equal(checkIn.metadata.members[0].checkedInVenueName,'Canonical venue name');
  assert.equal(checkIn.items.length,0);
  await assert.rejects(()=>queue.presence(c.token,{venueId:'unknown'},auth),{status:400});
  await assert.rejects(()=>queue.presence(c.token,{venueId:'catalogue-only'}),{status:403});
  const viewer=await queue.viewShare(c.token,auth);
  await assert.rejects(()=>queue.presence(viewer.viewToken,{venueId:'catalogue-only'},auth),{status:403});
 } finally {sqlite.close();}
});
