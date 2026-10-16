import {parseInvite,isViewToken} from './shared-protocol';
import {withinOslo,type RoutePlan} from './routes';

// Construct links from the public invite only. Member/admin credentials are
// deliberately dropped even if a caller passes a URL containing extra fields.
export function savedRouteInvite(invite:string,routeId:string):string{
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(routeId))throw new Error('Invalid saved route.');
 const {baseUrl,token}=parseInvite(invite);
 return baseUrl+'/join#'+new URLSearchParams({[isViewToken(token)?'view':'session']:token,route:routeId});
}
export function isRoutePlan(value:unknown):value is RoutePlan{
 if(!value||typeof value!=='object')return false;
 const p=value as RoutePlan;
 if(p.minSpacingMeters!==undefined&&(!Number.isFinite(p.minSpacingMeters)||p.minSpacingMeters<0||p.minSpacingMeters>2000))return false;
 if(p.mode!==undefined&&p.mode!=='spread'&&p.mode!=='cheapest')return false;
 const place=(v:unknown)=>{if(!v||typeof v!=='object')return false;const x=v as RoutePlan['start'];return typeof x.id==='string'&&typeof x.name==='string'&&withinOslo(x);};
 const walk=(v:unknown)=>{if(!v||typeof v!=='object')return false;const x=v as RoutePlan['walk'];return Number.isFinite(x.distance)&&x.distance>=0&&Number.isFinite(x.duration)&&x.duration>=0&&Array.isArray(x.coordinates)&&x.coordinates.length>=2&&x.coordinates.length<=15000&&x.coordinates.every(c=>Array.isArray(c)&&c.length>=2&&withinOslo({longitude:c[0],latitude:c[1]}));};
 return place(p.start)&&place(p.end)&&walk(p.walk)&&walk(p.direct)&&Array.isArray(p.stops)&&p.stops.length<=5&&p.stops.every(s=>s?.venue&&typeof s.venue.id==='string'&&typeof s.venue.name==='string'&&typeof s.venue.address==='string'&&Number.isFinite(s.venue.latitude)&&Number.isFinite(s.venue.longitude)&&s.offer&&typeof s.offer.id==='string'&&typeof s.offer.beer==='string'&&typeof s.offer.condition==='string'&&Number.isFinite(s.offer.price)&&s.offer.price>0&&Number.isFinite(s.offer.ml)&&s.offer.ml>0)&&Number.isInteger(p.requestedStops)&&p.requestedStops>=1&&p.requestedStops<=5&&Number.isFinite(p.maxExtraSeconds)&&p.maxExtraSeconds>=0;
}
