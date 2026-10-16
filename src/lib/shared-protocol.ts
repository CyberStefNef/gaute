import type { PlannedBeer } from './domain';
import type {RoutePlan} from './routes';
export type SharedItem=PlannedBeer & {rank:number;deleted?:boolean};
export type QueueOperation={id:string;itemId:string;type:'add'|'patch'|'remove';item?:SharedItem;patch?:Partial<Pick<SharedItem,'done'|'note'|'rank'>>};
export type GroupMember={id:string;name:string};
export type GroupRatingRound={id:string;venueId:string;venueName:string;status:'voting'|'revealed';eligibleMemberIds:string[];submittedMemberIds:string[];myScore?:number;ratings?:{memberId:string;score:number}[]};
export type SavedGroupRoute={id:string;name:string;plan:RoutePlan;createdAt:string};
export type GroupMetadata={members:GroupMember[];adminMemberId:string;currentVenueId?:string;currentRoundId?:string;rounds:GroupRatingRound[];routes:SavedGroupRoute[]};
export type QueueSnapshot={revision:number;items:SharedItem[];metadata?:GroupMetadata};
export type SharedSession={token:string;baseUrl:string;installationId:string;outbox:QueueOperation[];snapshot:QueueSnapshot;memberToken?:string;adminToken?:string;memberId?:string;memberName?:string};
export const SHARED_BASE_URL='https://gautesbeercorner.stef-mue02.chatgpt.site';
export const LEGACY_SHARED_BASE_URL='https://stef-laptop.tail2c84a9.ts.net:10000';
export function applyOperations(snapshot:QueueSnapshot,operations:QueueOperation[]):QueueSnapshot{
 const items=new Map(snapshot.items.map(x=>[x.id,{...x}]));
 for(const op of operations){const item=items.get(op.itemId);if(op.type==='add'&&op.item&&!item)items.set(op.itemId,{...op.item});else if(op.type==='remove'&&item)items.set(op.itemId,{...item,deleted:true});else if(op.type==='patch'&&item&&!item.deleted)items.set(op.itemId,{...item,...op.patch});}
 return {...snapshot,items:[...items.values()]};
}
export function visibleItems(snapshot:QueueSnapshot){return snapshot.items.filter(x=>!x.deleted).sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id)).map(({rank:_,deleted:__,...x})=>x);}
export function parseInvite(value:string):{token:string;baseUrl:string}{
 let token=value.trim(),baseUrl=SHARED_BASE_URL;
 if(token.includes('://')){const url=new URL(token);if(!['https:','gautesbeercorner:'].includes(url.protocol))throw new Error('Use an HTTPS invite link.');token=new URLSearchParams(url.hash.slice(1)).get('session')||url.searchParams.get('session')||'';if(url.protocol==='https:'){if(url.origin!==SHARED_BASE_URL&&url.origin!==LEGACY_SHARED_BASE_URL&&!url.hostname.endsWith('.convex.site'))throw new Error('This invite uses an unsupported queue server.');baseUrl=url.origin;}}
 if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new Error('Paste the complete invite link.');return {token,baseUrl};
}
