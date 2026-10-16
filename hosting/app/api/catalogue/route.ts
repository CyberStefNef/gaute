import seed from '../../../../src/data/catalogue.json';
import {cheapest,type Venue} from '../../../lib/domain';
import {conditionLabel} from '../../../lib/copy';
export const dynamic='force-dynamic';
export function GET(){const now=new Date();return Response.json({...seed,venues:seed.venues.map(value=>{const v=value as Venue,offer=cheapest(v,now);return{...v,offers:offer?[{...offer,displayCondition:conditionLabel(offer.condition)}]:[]};})},{headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}});}
