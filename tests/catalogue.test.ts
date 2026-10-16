import {test} from 'node:test';import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';import {cheapest,type Catalogue} from '../src/lib/domain';
const catalogue=JSON.parse(readFileSync(new URL('../src/data/catalogue.json',import.meta.url),'utf8')) as Catalogue;
test('first party regular offers remain selectable, including explicitly undiscounted alcohol',()=>{
 const venues=catalogue.venues.filter(v=>v.offers.some(o=>o.sourceKind==='menu'));
 assert.ok(venues.length>=12);
 for(const venue of venues)assert.ok(cheapest({...venue,offers:venue.offers.filter(o=>o.sourceKind==='menu')},new Date('2026-10-16T18:00Z'),true),venue.name);
 const doner=venues.find(v=>v.name==='Döner Bros Oslo S')!;
 assert.equal(cheapest(doner,new Date('2026-10-16T18:00Z'))?.price,48);
});
test('actual half-litre filter retains verified KosKos size alternative',()=>{
 const venue=catalogue.venues.find(v=>v.name.startsWith('KosKos'))!;
 assert.equal(cheapest(venue,new Date(),true)?.ml,600);
 assert.equal(cheapest(venue,new Date(),true,true)?.price,129);
});
