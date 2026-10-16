export type Offer = {
  id: string; beer: string; price: number; ml: number; checkedAt: string;
  condition: string; source?: string; sourceKind: 'guide' | 'menu' | 'imported';
};
export type Venue = {
  id: string; name: string; address: string; latitude: number | null; longitude: number | null;
  offers: Offer[]; menuUrl?: string; menuStatus?: string; menuCheckedAt?: string; evidenceUrl?: string; reviewNotes?: string;
  discoveryUrl?: string; discoveryWebsite?: string; discoveryMenuUrl?: string; discoveryReviewStatus?: 'pending' | 'reviewed';
  website?: string;
  openingHours?: { text: string; source: string; sourceKind: 'official' | 'listing' | 'osm'; checkedAt: string; notes?: string };
  notices?: { text: string; source: string; checkedAt: string }[];
};
export type Catalogue = { fetchedAt: string; venues: Venue[]; source: string };
export type PlannedBeer = { id: string; venueId: string; venue: string; beer: string; price: number; ml: number; done: boolean; note: string; condition: string; source?: string; sourceKind?: Offer['sourceKind']; addedAt: string };
export const perHalf = (offer: Pick<Offer, 'price' | 'ml'>) => offer.price * 500 / offer.ml;
export const money = (value: number) => new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 1 }).format(value);
export function osloClock(date: Date) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return { day: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(p.find(x=>x.type==='weekday')!.value), minute: Number(p.find(x=>x.type==='hour')!.value)*60+Number(p.find(x=>x.type==='minute')!.value) };
}
const days = ['søndag','mandag','tirsdag','onsdag','torsdag','fredag','lørdag'];
// Unknown conditions are deliberately not treated as valid deals.
export function eligible(offer: Offer, date: Date, regularOnly = false): boolean {
  if (!(offer.price > 0 && offer.ml > 0)) return false;
  const c = offer.condition.toLowerCase();
  if (/student|medlem|vennepris/.test(c)) return false;
  const regular = /alltid|ingen annen|utenom happy|ordinær|regular/.test(c);
  if (regular) return true;
  if (regularOnly) return false;
  const clock = osloClock(date);
  const named = days.map((d,i)=>c.includes(d)?i:-1).filter(i=>i>=0);
  const dayRange=c.match(new RegExp('('+days.join('|')+')\\s*[-–]\\s*('+days.join('|')+')'));
  if(dayRange){const start=days.indexOf(dayRange[1]),end=days.indexOf(dayRange[2]);for(let d=start;d!==end;d=(d+1)%7)if(!named.includes(d))named.push(d);}
  if (named.length && !named.includes(clock.day)) return false;
  const until = c.match(/(?:frem til|fram til|før|til)\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?/);
  const from = c.match(/(?:fra|etter)\s*(?:kl\.?\s*)?(\d{1,2})(?:[:.](\d{2}))?/);
  const range = c.match(/(?:kl\.?\s*|mellom\s*)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:[-–]|og)\s*(\d{1,2})(?:[:.](\d{2}))?/);
  if (range) { const a=+range[1]*60+(+(range[2]||0)), b=+range[3]*60+(+(range[4]||0)); return b>a ? clock.minute>=a&&clock.minute<b : clock.minute>=a||clock.minute<b; }
  if (until && clock.minute >= +until[1]*60+(+(until[2]||0))) return false;
  if (from && clock.minute < +from[1]*60+(+(from[2]||0))) return false;
  return !!(named.length || until || from || /hele åpningstiden|til stengetid/.test(c));
}
// Official menu observations replace imported prices for the entire venue.
export function authoritativeOffers(venue: Venue): Offer[] {
  const menu = venue.offers.filter(o=>o.sourceKind==='menu');
  return menu.length ? menu : venue.offers;
}
export function cheapest(venue: Venue, date: Date, regularOnly = false, exactHalf = false): Offer | undefined {
  return authoritativeOffers(venue)
    .filter(o=>eligible(o,date,regularOnly)&&(!exactHalf||o.ml===500))
    .sort((a,b)=>perHalf(a)-perHalf(b)||a.price-b.price)[0];
}
export function distanceKm(a: {latitude:number;longitude:number}, b: {latitude:number;longitude:number}) {
  const r=Math.PI/180, dlat=(b.latitude-a.latitude)*r, dlon=(b.longitude-a.longitude)*r;
  const h=Math.sin(dlat/2)**2+Math.cos(a.latitude*r)*Math.cos(b.latitude*r)*Math.sin(dlon/2)**2;
  return 6371*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
