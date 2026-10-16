import seedText from '../../../../src/data/catalogue.json?raw';
import {cheapest,type Catalogue,type Venue} from '../../../lib/domain';
import {conditionLabel} from '../../../lib/copy';
const seed=JSON.parse(seedText) as Catalogue;
const headers={'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'};
export const dynamic='force-dynamic';
export function GET(request:Request){
 // Android keeps every serving/time option and applies its own active filters.
 if(new URL(request.url).searchParams.get('full')==='1')return new Response(seedText,{headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
 const now=new Date();
 return Response.json({...seed,venues:seed.venues.map(value=>{const v=value as Venue,offer=cheapest(v,now);return{...v,offers:offer?[{...offer,displayCondition:conditionLabel(offer.condition)}]:[]};})},{headers});
}
