import {readState,writeState} from './storage';
import {SHARED_BASE_URL,LEGACY_SHARED_BASE_URL,applyOperations,parseInvite,visibleItems,type QueueOperation,type QueueSnapshot,type SharedSession,type SharedItem,type SavedGroupRoute} from './shared-protocol';
import type {PlannedBeer} from './domain';
import type {RoutePlan} from './routes';
export type SharedStatus='personal'|'syncing'|'synced'|'offline';
type GroupIdentity=Pick<SharedSession,'memberToken'|'adminToken'|'memberId'|'memberName'>;
type MemberResponse={memberToken:string;memberId:string;snapshot:QueueSnapshot};
const unique=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,12);
class QueueRequestError extends Error{constructor(message:string,readonly status:number){super(message);}}
async function request(base:string,path:string,token?:string,body?:unknown,identity?:GroupIdentity){
 const r=await fetch(base+path,{method:body!==undefined?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(identity?.memberToken?{'X-Queue-Member':identity.memberToken}:{}),...(identity?.adminToken?{'X-Queue-Admin':identity.adminToken}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)});
 const result=await r.json();if(!r.ok)throw new QueueRequestError(result.error||'Shared queue unavailable',r.status);return result;
}
export class SharedQueueSync{
 session:SharedSession|null=null;status:SharedStatus='personal';error='';private running=false;private waitForSync=Promise.resolve();private finishSync?:()=>void;private writes=Promise.resolve();private network=Promise.resolve();private identities:Record<string,GroupIdentity>={};
 constructor(private changed:(plan:PlannedBeer[]|null)=>void){}
 private emit(){this.changed(this.session?visibleItems(applyOperations(this.session.snapshot,this.session.outbox)):null);}
 private identityKey(s:Pick<SharedSession,'baseUrl'|'token'>){return s.baseUrl+'#'+s.token;}
 private remember(s:SharedSession){if(s.memberToken)this.identities[this.identityKey(s)]={memberToken:s.memberToken,adminToken:s.adminToken,memberId:s.memberId,memberName:s.memberName};}
 private save(){if(this.session)this.remember(this.session);const state=this.session?JSON.parse(JSON.stringify(this.session)):null,identities=JSON.parse(JSON.stringify(this.identities));this.writes=this.writes.catch(()=>{}).then(async()=>{await writeState('sharedGroupIdentities',identities);await writeState('sharedSession',state);});return this.writes;}
 private api(s:SharedSession,path:string,body?:unknown){const task=this.network.then(()=>request(s.baseUrl,path,s.token,body,s));this.network=task.then(()=>{},()=>{});return task;}
 private apply(s:SharedSession,snapshot:QueueSnapshot){if(this.session===s){s.snapshot=snapshot;this.emit();}}
 async hydrate(){const [session,identities]=await Promise.all([readState<SharedSession>('sharedSession'),readState<Record<string,GroupIdentity>>('sharedGroupIdentities')]);this.identities=identities||{};this.session=session;if(session){Object.assign(session,this.identities[this.identityKey(session)]||{});this.status='offline';this.emit();}}
 async identity(){let id=await readState<string>('installationId');if(!id){id='install-'+unique();await writeState('installationId',id);}return id;}
 async create(plan:PlannedBeer[],name='Host'){if(this.session)throw new Error('Leave the existing shared queue before creating another.');await this.createGroup(plan,name);}
 async moveOnline(plan:PlannedBeer[]){const previous=this.session;if(previous?.baseUrl!==LEGACY_SHARED_BASE_URL)throw new Error('This group already uses online sharing.');if(this.pending)throw new Error('Sync pending changes before moving the queue.');this.remember(previous);await this.createGroup(plan,previous.memberName||'Host');}
 private async createGroup(plan:PlannedBeer[],name:string){
  if(plan.length>300)throw new Error('A shared queue can contain up to 300 beers.');
  const installationId=await this.identity(),result=await request(SHARED_BASE_URL,'/api/queues',undefined,{name:name.trim()||'Host',installationId});
  const s:SharedSession={token:result.token,baseUrl:SHARED_BASE_URL,installationId,outbox:[],snapshot:result.snapshot||{revision:0,items:[]},memberToken:result.memberToken,adminToken:result.adminToken,memberId:result.memberId,memberName:name.trim()||'Host'};this.session=s;
  for(const [rank,item] of plan.entries())s.outbox.push({id:s.installationId+'-'+unique(),type:'add',itemId:item.id,item:{...item,rank}});
  await this.save();this.emit();await this.waitForSync;await this.sync();
 }
 async join(invite:string,name?:string){
  const {token,baseUrl}=parseInvite(invite);if(this.session?.token===token&&this.session.baseUrl===baseUrl){if(name?.trim()&&name.trim()!==this.session.memberName)await this.renameMember(name);return;}
  if(this.pending)throw new Error('Sync your pending changes before joining another queue.');
  const s:SharedSession={token,baseUrl,installationId:await this.identity(),outbox:[],snapshot:{revision:0,items:[]},...this.identities[this.identityKey({baseUrl,token})]};
  const memberName=name?.trim()||s.memberName||'Friend';
  try{const member=await this.api(s,'/api/members',{name:memberName,installationId:s.installationId}) as MemberResponse;Object.assign(s,{memberToken:member.memberToken,memberId:member.memberId,memberName,snapshot:member.snapshot});}
  catch(e){if(!(baseUrl===LEGACY_SHARED_BASE_URL&&e instanceof QueueRequestError&&(e.status===404||e.status===405)))throw e;s.snapshot=await this.api(s,'/api/queue') as QueueSnapshot;}
  this.session=s;this.status='synced';await this.save();this.emit();
 }
 async leave(){if(this.pending)throw new Error('Sync your pending changes before leaving this queue.');if(this.session)this.remember(this.session);this.session=null;this.status='personal';this.error='';await this.save();this.emit();}
 get shareUrl(){return this.session?this.session.baseUrl+'/join#session='+this.session.token:'';}
 get pending(){return this.session?.outbox.length||0;}
 async renameMember(name:string){const s=this.session;if(!s)throw new Error('Join a group first.');const trimmed=name.trim();if(!trimmed||trimmed.length>40)throw new Error('Use a name between 1 and 40 characters.');const r=await this.api(s,'/api/members',{name:trimmed,installationId:s.installationId}) as MemberResponse;if(this.session!==s)return;Object.assign(s,{memberToken:r.memberToken,memberId:r.memberId,memberName:trimmed});this.apply(s,r.snapshot);await this.save();}
 private async groupAction(path:string,body:unknown){const s=this.session;if(!s)throw new Error('Join a group first.');if(!s.memberToken)await this.renameMember(s.memberName||'Friend');const snapshot=await this.api(s,path,body) as QueueSnapshot;this.apply(s,snapshot);await this.save();return snapshot;}
 async startRatingRound(venueId:string,venueName:string){await this.groupAction('/api/ratings',{action:'start',venueId,venueName});}
 async voteRating(roundId:string,score:number){await this.groupAction('/api/ratings',{action:'vote',roundId,score});}
 async revealRatingRound(roundId:string){await this.groupAction('/api/ratings',{action:'reveal',roundId});}
 async saveRoute(name:string,plan:RoutePlan):Promise<{route:SavedGroupRoute;invite:string}>{const id='route-'+unique(),snapshot=await this.groupAction('/api/routes',{action:'save',id,name,plan}),route=snapshot.metadata?.routes.find(r=>r.id===id);if(!route)throw new Error('The route was not saved. Try again.');return {route,invite:this.shareUrl+'&route='+encodeURIComponent(id)};}
 async removeRoute(id:string){await this.groupAction('/api/routes',{action:'remove',id});}
 operation(op:Omit<QueueOperation,'id'>){if(!this.session)return;this.session.outbox.push({...op,id:this.session.installationId+'-'+unique()});this.status='syncing';this.emit();void this.save().then(()=>this.sync()).catch(()=>{this.status='offline';this.error='Could not save changes on this device';this.emit();});}
 add(item:PlannedBeer){const items=this.session?applyOperations(this.session.snapshot,this.session.outbox).items:[];if(items.length>=300){this.error='Queue limit reached (300 total beers). Start a new evening from your personal queue.';this.emit();return;}this.operation({type:'add',itemId:item.id,item:{...item,rank:Math.max(-1,...items.map(x=>x.rank))+1}});}
 patch(id:string,patch:QueueOperation['patch']){if(patch?.note&&patch.note.length>2000){this.error='Notes can contain up to 2000 characters.';this.emit();return;}this.operation({type:'patch',itemId:id,patch});}
 remove(id:string){this.operation({type:'remove',itemId:id});}
 move(id:string,delta:number){if(!this.session)return;const items=applyOperations(this.session.snapshot,this.session.outbox).items.filter(x=>!x.deleted).sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id)),i=items.findIndex(x=>x.id===id),j=i+delta;if(i<0||j<0||j>=items.length)return;const before=delta<0?items[j-1]?.rank:items[j].rank,after=delta<0?items[j].rank:items[j+1]?.rank;this.patch(id,{rank:before===undefined?after!-1:after===undefined?before+1:(before+after)/2});}
 async sync(){
  if(!this.session||this.running)return;this.running=true;this.waitForSync=new Promise(resolve=>{this.finishSync=resolve;});const s=this.session;this.status='syncing';this.emit();
  try{do{const batch=s.outbox.slice(0,10),snapshot=await this.api(s,'/api/queue',batch.length?{operations:batch}:undefined) as QueueSnapshot;if(this.session!==s)return;const accepted=new Set(batch.map(x=>x.id));s.outbox=s.outbox.filter(x=>!accepted.has(x.id));this.apply(s,snapshot);await this.save();}while(s.outbox.length);
   if(s.snapshot.metadata&&!s.memberToken)await this.renameMember(s.memberName||'Friend');
   this.status='synced';this.error='';
  }catch(e){this.status='offline';this.error=e instanceof TypeError?'Connection unavailable · saved changes will retry':e instanceof Error?e.message+' · changes remain saved on this device':'Connection unavailable · saved changes will retry';}finally{this.running=false;this.finishSync?.();this.finishSync=undefined;this.emit();}
 }
}
export type {SharedSession,SharedItem};
