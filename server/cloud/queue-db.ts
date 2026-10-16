import {DatabaseSync} from 'node:sqlite';import {randomBytes,createHash} from 'node:crypto';
import {applyOperations,type QueueOperation,type QueueSnapshot,type SharedItem} from '../../src/lib/shared-protocol';
const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
const text=(v:unknown,max=2000)=>typeof v==='string'&&v.length<=max;
export function validOperation(value:unknown):value is QueueOperation{
 if(!value||typeof value!=='object')return false;const o=value as QueueOperation;
 if(!text(o.id,160)||!text(o.itemId,120)||!o.id||!o.itemId)return false;
 if(o.type==='remove')return true;
 if(o.type==='patch'){const p=o.patch;return !!p&&Object.keys(p).length>0&&Object.entries(p).every(([k,v])=>k==='note'?text(v):k==='done'?typeof v==='boolean':k==='rank'?typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e12:false);}
 if(o.type!=='add'||!o.item)return false;const i=o.item;
 return i.id===o.itemId&&['id','venueId','venue','beer','addedAt','condition','note'].every(k=>text(i[k as keyof SharedItem]))&&(i.source===undefined||text(i.source))&&(i.sourceKind===undefined||['guide','menu','imported'].includes(i.sourceKind))&&typeof i.done==='boolean'&&i.price>0&&i.price<10000&&Number.isFinite(i.price)&&i.ml>0&&i.ml<=10000&&Number.isInteger(i.ml)&&Number.isFinite(i.rank)&&Math.abs(i.rank)<1e12&&!i.deleted;
}
export class QueueDatabase{
 readonly db:DatabaseSync;
 constructor(file:string){this.db=new DatabaseSync(file);this.db.exec(`PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS shared_queues(id TEXT PRIMARY KEY,revision INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);CREATE TABLE IF NOT EXISTS shared_items(queue_id TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(queue_id,id));CREATE TABLE IF NOT EXISTS shared_operations(queue_id TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(queue_id,id));`);}
 create(){const token=randomBytes(32).toString('base64url'),now=new Date().toISOString();this.db.prepare('INSERT INTO shared_queues VALUES(?,0,?,?)').run(hash(token),now,now);return {token,revision:0,items:[]};}
 get(token:string):QueueSnapshot|null{const id=hash(token),queue=this.db.prepare('SELECT revision FROM shared_queues WHERE id=?').get(id) as {revision:number}|undefined;return queue?{revision:queue.revision,items:(this.db.prepare('SELECT value FROM shared_items WHERE queue_id=?').all(id) as {value:string}[]).map(x=>JSON.parse(x.value))}:null;}
 apply(token:string,operations:QueueOperation[]):QueueSnapshot|null{
  if(operations.length>100||!operations.every(validOperation))throw new Error('Invalid queue changes');
  this.db.exec('BEGIN IMMEDIATE');try{const state=this.get(token);if(!state){this.db.exec('ROLLBACK');return null;}const id=hash(token);let count=0;
   for(const op of operations){if(this.db.prepare('SELECT id FROM shared_operations WHERE queue_id=? AND id=?').get(id,op.id))continue;
    if(op.type==='add'&&!state.items.some(x=>x.id===op.itemId)&&state.items.length>=300)throw new Error('This queue has reached its 300-item limit.');
    const merged=applyOperations(state,[op]);state.items=merged.items;const item=state.items.find(x=>x.id===op.itemId);if(item)this.db.prepare('INSERT OR REPLACE INTO shared_items VALUES(?,?,?)').run(id,item.id,JSON.stringify(item));this.db.prepare('INSERT INTO shared_operations VALUES(?,?)').run(id,op.id);count++;
   }
   if(count){state.revision+=count;this.db.prepare('UPDATE shared_queues SET revision=?,updated_at=? WHERE id=?').run(state.revision,new Date().toISOString(),id);}this.db.exec('COMMIT');return state;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
}
