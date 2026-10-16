import type {Offer,PlannedBeer} from './domain';
import type {RoutePlan} from './routes';

/** Only an independently sourced menu observation may publish a price-source link. */
export function publicPriceSource(offer:Pick<Offer,'source'|'sourceKind'>){
 if(offer.sourceKind!=='menu'||!offer.source)return undefined;
 try{const url=new URL(offer.source);return /^https?:$/.test(url.protocol)&&url.hostname!=='gaute.beer'&&!url.hostname.endsWith('.ts.net')?url.href:undefined;}catch{return undefined;}
}
export function publicOffer(offer:Offer):Offer{
 const source=publicPriceSource(offer);
 return {id:offer.id,beer:offer.beer,price:offer.price,ml:offer.ml,condition:offer.condition,checkedAt:offer.checkedAt,sourceKind:source?'menu':'imported',...(source?{source}:{})};
}
export function publicPlannedBeer<T extends PlannedBeer>(item:T):T{
 const {source:_,sourceKind:__,...rest}=item;
 const source=publicPriceSource({source:item.source,sourceKind:item.sourceKind||'imported'});
 return {...rest,sourceKind:source?'menu':'imported',...(source?{source}:{})} as T;
}
/** Saved routes keep their observations; stale source metadata is never re-published. */
export function publicSavedPlan(value:Record<string,unknown>):Record<string,unknown>{
 const plan=value as unknown as RoutePlan;
 return {...value,stops:plan.stops.map(({venue,offer})=>({venue:{id:venue.id,name:venue.name,address:venue.address,latitude:venue.latitude,longitude:venue.longitude,offers:[]},offer:publicOffer(offer)}))};
}
