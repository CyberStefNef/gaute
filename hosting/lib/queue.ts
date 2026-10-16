import {applyOperations,type QueueOperation,type QueueSnapshot,type SharedItem} from './shared-protocol';
import {conditionLabel} from './copy';
import {publicPlannedBeer,publicSavedPlan} from '../../src/lib/public-prices';
export type QueueHeaders={memberToken?:string;adminToken?:string};
type Member={id:string;name:string;tokenHash:string;checkedInVenueId?:string;checkedInVenueName?:string;checkedInAt?:string};
type RatingRound={id:string;venueId:string;venueName:string;status:'voting'|'revealed';eligibleMemberIds:string[];scores:Record<string,number>};
type SavedRoute={id:string;name:string;plan:Record<string,unknown>;createdAt:string};
type Metadata={members:Member[];adminMemberId:string;currentVenueId?:string;currentVenueName?:string;currentRoundId?:string;viewTokenHash?:string;rounds:RatingRound[];routes:SavedRoute[]};
type QueueRow={id:string;revision:number;mutation_id:string;admin_hash:string;metadata:string};
type InternalState={row:QueueRow;metadata:Metadata;items:SharedItem[]};
export class QueueError extends Error{status:number;constructor(status:number,message:string){super(message);this.status=status;}}
export const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization,Content-Type,X-Queue-Member,X-Queue-Admin','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
export function json(data:unknown,status=200){return Response.json(data,{status,headers});}
export const noContent=()=>new Response(null,{status:204,headers});
export function identities(request:Request):QueueHeaders{return {memberToken:request.headers.get('X-Queue-Member')||undefined,adminToken:request.headers.get('X-Queue-Admin')||undefined};}
const EDIT_TOKEN=/^[A-Za-z0-9_-]{43}$/;
const VIEW_TOKEN=/^view\.([a-f0-9]{64})\.[A-Za-z0-9_-]{43}$/;
function assertEditable(token:string){if(VIEW_TOKEN.test(token))throw new QueueError(403,'This invite is view-only');}
export function bearer(request:Request){const token=(request.headers.get('Authorization')||'').replace(/^Bearer /,'');if(!EDIT_TOKEN.test(token)&&!VIEW_TOKEN.test(token))throw new QueueError(401,'Invite required');return token;}
export async function body(request:Request,maxBytes=65536){if(Number(request.headers.get('Content-Length'))>maxBytes)throw new QueueError(413,'Request too large');const reader=request.body?.getReader();if(!reader)throw new QueueError(400,'Request body required');let bytes=0;const chunks:Uint8Array[]=[];for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>maxBytes){await reader.cancel();throw new QueueError(413,'Request too large');}chunks.push(value);}const combined=new Uint8Array(bytes);let at=0;for(const chunk of chunks){combined.set(chunk,at);at+=chunk.length;}try{return JSON.parse(new TextDecoder().decode(combined));}catch{throw new QueueError(400,'Invalid JSON');}}
export async function handle(action:()=>Promise<Response>){try{return await action();}catch(e){if(e instanceof QueueError)return json({error:e.message},e.status);console.error('Queue request failed',e instanceof Error?e.message:'Unknown error');return json({error:'Queue service unavailable. Please retry.'},503);}}
const randomToken=()=>{const bytes=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
async function digest(token?:string){if(!token)return '';const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');}
const text=(value:unknown,max=2000):value is string=>typeof value==='string'&&value.length<=max;
function cleanName(value:unknown,fallback?:string){if(value===undefined&&fallback)return fallback;if(!text(value,40)||!value.trim())throw new QueueError(400,'Use a name of1–40 characters');return value.trim();}
export function validOperation(value:unknown):value is QueueOperation{
 if(!value||typeof value!=='object')return false;const op=value as QueueOperation;
 if(!text(op.id,160)||!text(op.itemId,120)||!op.id||!op.itemId)return false;
 if(op.type==='remove')return true;
 if(op.type==='patch'){const p=op.patch;return !!p&&Object.keys(p).length>0&&Object.entries(p).every(([k,v])=>k==='note'?text(v):k==='done'?typeof v==='boolean':k==='rank'?typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e12:false);}
 if(op.type!=='add'||!op.item)return false;const i=op.item;
 return i.id===op.itemId&&['id','venueId','venue','beer','addedAt','condition','note'].every(k=>text(i[k as keyof SharedItem]))&&(i.source===undefined||text(i.source))&&(i.sourceKind===undefined||['guide','menu','imported'].includes(i.sourceKind))&&typeof i.done==='boolean'&&i.price>0&&i.price<10000&&Number.isFinite(i.price)&&i.ml>0&&i.ml<=10000&&Number.isInteger(i.ml)&&Number.isFinite(i.rank)&&Math.abs(i.rank)<1e12&&!i.deleted;
}
function project(state:InternalState,memberHash:string,access:'view'|'edit'='edit'){const me=state.metadata.members.find(x=>x.tokenHash===memberHash);return {access,revision:state.row.revision,items:state.items.map(x=>({...publicPlannedBeer(x),displayCondition:conditionLabel(x.condition)})),metadata:{members:state.metadata.members.map(({id,name,checkedInVenueId,checkedInVenueName,checkedInAt})=>({id,name,checkedInVenueId,checkedInVenueName,checkedInAt})),adminMemberId:state.metadata.adminMemberId,currentVenueId:state.metadata.currentVenueId,currentVenueName:state.metadata.currentVenueName||state.items.find(x=>!x.deleted&&x.venueId===state.metadata.currentVenueId)?.venue,currentRoundId:state.metadata.currentRoundId,rounds:state.metadata.rounds.map(round=>({id:round.id,venueId:round.venueId,venueName:round.venueName,status:round.status,eligibleMemberIds:round.eligibleMemberIds,submittedMemberIds:Object.keys(round.scores),...(me&&round.scores[me.id]!==undefined?{myScore:round.scores[me.id]}:{}),...(round.status==='revealed'?{ratings:Object.entries(round.scores).map(([memberId,score])=>({memberId,score}))}:{})})),routes:state.metadata.routes.map(route=>({...route,plan:publicSavedPlan(route.plan)}))}};}
function requireMember(state:InternalState,memberHash:string){const member=state.metadata.members.find(x=>x.tokenHash===memberHash);if(!member)throw new QueueError(403,'Join this group before making this change');return member;}
function requireAdmin(state:InternalState,adminHash:string){if(!adminHash||adminHash!==state.row.admin_hash)throw new QueueError(403,'Only the queue creator can do this');}
function validatePlan(value:unknown){
 const plan=value as Record<string,unknown>|null;
 if(!plan||typeof plan!=='object'||Array.isArray(plan))throw new QueueError(400,'Route plan required');
 const finite=(n:unknown,min=0,max=1e9)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
 const place=(v:unknown)=>{const p=v as Record<string,unknown>|null;return !!p&&text(p.id,200)&&text(p.name,300)&&finite(p.latitude,-90,90)&&finite(p.longitude,-180,180);};
 if(!place(plan.start)||!place(plan.end))throw new QueueError(400,'Valid route endpoints required');
 if(!Array.isArray(plan.stops)||plan.stops.length>5)throw new QueueError(400,'Routes require a stops array with at most5 stops');
 for(const v of plan.stops){const stop=v as {venue?:Record<string,unknown>;offer?:Record<string,unknown>};if(!stop||!place(stop.venue)||!stop.offer||!text(stop.offer.beer,300)||!finite(stop.offer.price,0.01,10000)||!finite(stop.offer.ml,1,10000))throw new QueueError(400,'Valid bar and beer details required for each stop');}
 let coordinateCount=0;
 for(const key of ['walk','direct']){const route=plan[key] as Record<string,unknown>|null;if(!route||!finite(route.distance)||!finite(route.duration)||!Array.isArray(route.coordinates)||route.coordinates.length<2||route.coordinates.length>5000||!route.coordinates.every(p=>Array.isArray(p)&&p.length===2&&finite(p[0],-180,180)&&finite(p[1],-90,90)))throw new QueueError(400,'Valid walking coordinates, distance and duration required');coordinateCount+=route.coordinates.length;}
 if(coordinateCount>5000)throw new QueueError(400,'Routes may contain up to5000 total coordinates');
 for(const key of ['considered','requestedStops','maxExtraSeconds'])if(!finite(plan[key]))throw new QueueError(400,'Route planning details required');
 return plan;
}
export class CloudQueue{
 db:D1Database;
 constructor(db:D1Database,private findVenue?:(id:string)=>{id:string;name:string}|undefined){this.db=db;}
 async create(name?:unknown){const creatorName=cleanName(name,'Host');const token=randomToken(),adminToken=randomToken(),memberToken=randomToken(),id=await digest(token),memberId=crypto.randomUUID(),now=new Date().toISOString(),metadata:Metadata={members:[{id:memberId,name:creatorName,tokenHash:await digest(memberToken)}],adminMemberId:memberId,rounds:[],routes:[]};await this.db.prepare('INSERT INTO shared_queues(id,revision,mutation_id,admin_hash,metadata,created_at,updated_at) VALUES(?,0,?,?,?,?,?)').bind(id,crypto.randomUUID(),await digest(adminToken),JSON.stringify(metadata),now,now).run();const state:InternalState={row:{id,revision:0,mutation_id:'',admin_hash:'',metadata:JSON.stringify(metadata)},metadata,items:[]};return {token,adminToken,memberToken,memberId,adminMemberId:memberId,snapshot:project(state,await digest(memberToken))};}
 private async load(id:string){const results=await this.db.batch([this.db.prepare('SELECT * FROM shared_queues WHERE id=?').bind(id),this.db.prepare('SELECT value FROM shared_items WHERE queue_id=?').bind(id)]);const row=results[0].results[0] as unknown as QueueRow|undefined;if(!row)throw new QueueError(404,'Queue not found');return {row,metadata:JSON.parse(row.metadata) as Metadata,items:(results[1].results as {value:unknown}[]).map(r=>JSON.parse(String(r.value)) as SharedItem)};}
 async resolveId(token:string){const view=VIEW_TOKEN.exec(token);if(view)return view[1];if(!EDIT_TOKEN.test(token))throw new QueueError(401,'Invite required');return digest(token);}
 async get(token:string,auth:QueueHeaders={}){const state=await this.load(await this.resolveId(token)),view=VIEW_TOKEN.test(token);if(view&&(!state.metadata.viewTokenHash||state.metadata.viewTokenHash!==await digest(token)))throw new QueueError(403,'This view invite is no longer valid');return project(state,view?'':await digest(auth.memberToken),view?'view':'edit');}
 private async mutate(token:string,auth:QueueHeaders,change:(state:InternalState,memberHash:string,adminHash:string)=>Promise<{operations?:QueueOperation[];count?:number}|void>){assertEditable(token);const id=await this.resolveId(token),memberHash=await digest(auth.memberToken),adminHash=await digest(auth.adminToken);
  for(let attempt=0;attempt<6;attempt++){const state=await this.load(id),before=state.row.revision;const result=await change(state,memberHash,adminHash)||{},operations=result.operations||[],count=result.count??1;if(!count)return this.get(token,auth);const claim=crypto.randomUUID(),metadata=JSON.stringify(state.metadata);if(new TextEncoder().encode(metadata).length>1500000)throw new QueueError(400,'This group has reached its saved-data limit; remove an old route first');const changedIds=new Set(operations.map(o=>o.itemId)),changedItems=state.items.filter(i=>changedIds.has(i.id));const revision=before+count;
   const batch=await this.db.batch([
    this.db.prepare('UPDATE shared_queues SET revision=?,mutation_id=?,metadata=?,updated_at=? WHERE id=? AND revision=?').bind(revision,claim,metadata,new Date().toISOString(),id,before),
    this.db.prepare('INSERT INTO shared_items(queue_id,id,value) SELECT ?,json_extract(value,\'$.id\'),value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?) ON CONFLICT(queue_id,id) DO UPDATE SET value=excluded.value').bind(id,JSON.stringify(changedItems),id,claim),
    this.db.prepare('INSERT OR IGNORE INTO shared_operations(queue_id,id) SELECT ?,value FROM json_each(?) WHERE EXISTS(SELECT 1 FROM shared_queues WHERE id=? AND mutation_id=?)').bind(id,JSON.stringify(operations.map(o=>o.id)),id,claim),
   ]);
   if(batch[0].meta.changes===1){state.row.revision=revision;return project(state,memberHash);}
  }throw new QueueError(409,'Several friends changed the queue at once. Please retry.');
 }
 async apply(token:string,operations:unknown,auth:QueueHeaders={}){assertEditable(token);if(!Array.isArray(operations)||operations.length>100||!operations.every(validOperation))throw new QueueError(400,'Invalid queue changes');return this.mutate(token,auth,async(state)=>{const requested=operations as QueueOperation[],already=await this.db.prepare('SELECT id FROM shared_operations WHERE queue_id=? AND id IN(SELECT value FROM json_each(?))').bind(state.row.id,JSON.stringify(requested.map(o=>o.id))).all<{id:string}>(),seen=new Set(already.results.map(x=>x.id)),fresh=requested.filter(o=>{if(seen.has(o.id))return false;seen.add(o.id);return true;});if(!fresh.length)return {count:0};const merged=applyOperations({revision:state.row.revision,items:state.items} as QueueSnapshot,fresh);if(merged.items.length>300)throw new QueueError(400,'This queue has reached its 300-item limit. Start a new evening.');state.items=merged.items;return {operations:fresh,count:fresh.length};});}
 async member(token:string,data:unknown,auth:QueueHeaders={}){assertEditable(token);const input=data as {name?:unknown};const name=cleanName(input?.name,'Friend'),newToken=auth.memberToken||randomToken(),memberHash=await digest(newToken),newId=crypto.randomUUID();let memberId='';await this.mutate(token,auth,async state=>{const existing=state.metadata.members.find(x=>x.tokenHash===memberHash);if(existing){existing.name=name;memberId=existing.id;}else{if(auth.memberToken)throw new QueueError(403,'Member identity not recognized');if(state.metadata.members.length>=50)throw new QueueError(400,'This queue already has50 members');state.metadata.members.push({id:newId,name,tokenHash:memberHash});memberId=newId;}});return {memberToken:newToken,memberId,snapshot:await this.get(token,{memberToken:newToken})};}
 async ratings(token:string,data:unknown,auth:QueueHeaders={}){const input=data as {action?:string;venueId?:unknown;venueName?:unknown;roundId?:string;score?:number};return this.mutate(token,auth,async(state,memberHash,adminHash)=>{if(input.action==='start'){requireAdmin(state,adminHash);if(!text(input.venueId,120)||!input.venueId||!text(input.venueName,200)||!input.venueName)throw new QueueError(400,'Bar required');if(state.metadata.rounds.length>=30)throw new QueueError(400,'Rating-round limit reached');const round:RatingRound={id:crypto.randomUUID(),venueId:input.venueId,venueName:input.venueName,status:'voting',eligibleMemberIds:state.metadata.members.map(x=>x.id),scores:{}};state.metadata.rounds.push(round);state.metadata.currentRoundId=round.id;return;}
   const round=state.metadata.rounds.find(x=>x.id===input.roundId);if(!round)throw new QueueError(404,'Rating round not found');if(input.action==='reveal'){requireAdmin(state,adminHash);round.status='revealed';return;}if(input.action!=='vote')throw new QueueError(400,'Unknown rating action');const me=requireMember(state,memberHash);if(round.status==='revealed')throw new QueueError(409,'This round is already revealed');if(!round.eligibleMemberIds.includes(me.id))throw new QueueError(403,'You joined after this round started. Vote in the next round.');if(!Number.isInteger(input.score)||input.score!<1||input.score!>5)throw new QueueError(400,'Choose a whole-number score from1 to5');round.scores[me.id]=input.score!;if(round.eligibleMemberIds.every(id=>round.scores[id]!==undefined))round.status='revealed';});}
 async routes(token:string,data:unknown,auth:QueueHeaders={}){const input=data as {action?:string;id?:unknown;name?:unknown;plan?:unknown};return this.mutate(token,auth,async(state,memberHash)=>{requireMember(state,memberHash);if(!text(input.id,120)||!input.id)throw new QueueError(400,'Route ID required');if(input.action==='remove'){state.metadata.routes=state.metadata.routes.filter(x=>x.id!==input.id);return;}if(input.action!=='save')throw new QueueError(400,'Unknown route action');const name=cleanName(input.name);validatePlan(input.plan);const existing=state.metadata.routes.find(x=>x.id===input.id);if(!existing&&state.metadata.routes.length>=20)throw new QueueError(400,'This queue can save up to20 routes');const route:SavedRoute={id:input.id,name,plan:input.plan as Record<string,unknown>,createdAt:existing?.createdAt||new Date().toISOString()};state.metadata.routes=[...state.metadata.routes.filter(x=>x.id!==input.id),route];});}
 async viewShare(token:string,auth:QueueHeaders={}){assertEditable(token);const id=await this.resolveId(token),secretBytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('gautesbeercorner:view-invite:v1:'+token))),secret=btoa(String.fromCharCode(...secretBytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');const viewToken='view.'+id+'.'+secret,viewTokenHash=await digest(viewToken);await this.mutate(token,auth,async(state,memberHash)=>{requireMember(state,memberHash);if(state.metadata.viewTokenHash===viewTokenHash)return {count:0};state.metadata.viewTokenHash=viewTokenHash;});return {viewToken};}
 async presence(token:string,data:unknown,auth:QueueHeaders={}){
  return this.mutate(token,auth,async(state,memberHash)=>{
   const member=requireMember(state,memberHash);
   const input=data as {venueId?:unknown;scope?:unknown}|null;
   if(input?.scope!==undefined&&input.scope!=='member'&&input.scope!=='group')throw new QueueError(400,'Unknown location setting');
   const personal=input?.scope==='member',venueId=input?.venueId;
   if(venueId===null){
    if(personal){delete member.checkedInVenueId;delete member.checkedInVenueName;delete member.checkedInAt;}
    else{delete state.metadata.currentVenueId;delete state.metadata.currentVenueName;}
    return;
   }
   if(!text(venueId,120)||!venueId)throw new QueueError(400,'Choose a known venue');
   const known=this.findVenue?.(venueId);
   const item=known?{venueId:known.id,venue:known.name}:state.items.find(x=>!x.deleted&&x.venueId===venueId);
   if(!item)throw new QueueError(400,'Choose a venue from the directory or plan');
   if(personal){member.checkedInVenueId=item.venueId;member.checkedInVenueName=item.venue;member.checkedInAt=new Date().toISOString();}
   else{state.metadata.currentVenueId=item.venueId;state.metadata.currentVenueName=item.venue;}
  });
 }

}
