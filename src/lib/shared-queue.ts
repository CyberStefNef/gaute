import {readState,writeState} from './storage';
import {SHARED_BASE_URL,applyOperations,parseInvite,visibleItems,type QueueOperation,type QueueSnapshot,type SharedSession,type SharedItem} from './shared-protocol';
import type {PlannedBeer} from './domain';
export type SharedStatus='personal'|'syncing'|'synced'|'offline';
const unique=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,12);
async function request(base:string,path:string,token?:string,operations?:QueueOperation[]){
 const r=await fetch(base+path,{method:operations||path==='/api/queues'?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(operations?{body:JSON.stringify({operations})}:{}),signal:AbortSignal.timeout(12000)});
 const body=await r.json();if(!r.ok)throw new Error(body.error||'Shared queue unavailable');return body;
}
export class SharedQueueSync{
 session:SharedSession|null=null;status:SharedStatus='personal';error='';private running=false;private writes=Promise.resolve();
 constructor(private changed:(plan:PlannedBeer[]|null)=>void){}
 private emit(){this.changed(this.session?visibleItems(applyOperations(this.session.snapshot,this.session.outbox)):null);}
 private save(){const state=this.session?JSON.parse(JSON.stringify(this.session)):null;this.writes=this.writes.catch(()=>{}).then(()=>writeState('sharedSession',state));return this.writes;}
 async hydrate(){this.session=await readState<SharedSession>('sharedSession');if(this.session){this.status='offline';this.emit();}}
 async identity(){let id=await readState<string>('installationId');if(!id){id='install-'+unique();await writeState('installationId',id);}return id;}
 async create(plan:PlannedBeer[]){if(this.session)throw new Error('Leave the existing shared queue before creating another.');if(plan.length>300)throw new Error('A shared queue can contain up to300 beers.');const result=await request(SHARED_BASE_URL,'/api/queues');this.session={token:result.token,baseUrl:SHARED_BASE_URL,installationId:await this.identity(),outbox:[],snapshot:{revision:0,items:[]}};for(const [rank,item] of plan.entries())this.session.outbox.push({id:this.session.installationId+'-'+unique(),type:'add',itemId:item.id,item:{...item,rank}});await this.save();this.emit();await this.sync();}
 async join(invite:string){const {token,baseUrl}=parseInvite(invite);if(this.session?.token===token)return;if(this.pending)throw new Error('Sync your pending changes before joining another queue.');const state=await request(baseUrl,'/api/queue',token) as QueueSnapshot;this.session={token,baseUrl,installationId:await this.identity(),outbox:[],snapshot:state};this.status='synced';await this.save();this.emit();}
 async leave(){if(this.pending)throw new Error('Sync your pending changes before leaving this queue.');this.session=null;this.status='personal';await this.save();this.emit();}
 get shareUrl(){return this.session?this.session.baseUrl+'/join#session='+this.session.token:'';}
 get pending(){return this.session?.outbox.length||0;}
 operation(op:Omit<QueueOperation,'id'>){if(!this.session)return;this.session.outbox.push({...op,id:this.session.installationId+'-'+unique()});this.status='syncing';this.emit();void this.save().then(()=>this.sync()).catch(()=>{this.status='offline';this.error='Could not save changes on this device';this.emit();});}
 add(item:PlannedBeer){const items=this.session?applyOperations(this.session.snapshot,this.session.outbox).items:[];if(items.length>=300){this.error='Queue limit reached (300 total beers). Start a new evening from your personal queue.';this.emit();return;}this.operation({type:'add',itemId:item.id,item:{...item,rank:Math.max(-1,...items.map(x=>x.rank))+1}});}
 patch(id:string,patch:QueueOperation['patch']){if(patch?.note&&patch.note.length>2000){this.error='Notes can contain up to2000 characters.';this.emit();return;}this.operation({type:'patch',itemId:id,patch});}
 remove(id:string){this.operation({type:'remove',itemId:id});}
 move(id:string,delta:number){if(!this.session)return;const items=applyOperations(this.session.snapshot,this.session.outbox).items.filter(x=>!x.deleted).sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id)),i=items.findIndex(x=>x.id===id),j=i+delta;if(i<0||j<0||j>=items.length)return;const before=delta<0?items[j-1]?.rank:items[j].rank,after=delta<0?items[j].rank:items[j+1]?.rank;this.patch(id,{rank:before===undefined?after!-1:after===undefined?before+1:(before+after)/2});}
 async sync(){if(!this.session||this.running)return;this.running=true;const session=this.session;this.status='syncing';this.emit();try{let state:QueueSnapshot;do{const batch=session.outbox.slice(0,10);state=await request(session.baseUrl,'/api/queue',session.token,batch.length?batch:undefined);if(this.session!==session)return;const accepted=new Set(batch.map(x=>x.id));session.outbox=session.outbox.filter(x=>!accepted.has(x.id));session.snapshot=state;await this.save();this.emit();}while(session.outbox.length);this.status='synced';this.error='';}catch(e){this.status='offline';this.error=e instanceof Error?e.message+' · changes remain saved on this device':'Connection unavailable · saved changes will retry';}finally{this.running=false;this.emit();}}
}
export type {SharedSession,SharedItem};
