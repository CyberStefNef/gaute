import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicOffer,publicPlannedBeer,publicSavedPlan} from '../src/lib/public-prices';
import {validOperation} from '../hosting/lib/queue';
import type {Offer,PlannedBeer} from '../src/lib/domain';

const offer:Offer={id:'old',beer:'Pils',price:99,ml:500,condition:'Regular',checkedAt:'2026-10-16',source:'https://old-import.example/bar',sourceKind:'guide'};
test('imported observations retain their facts without borrowing menu verification or source links',()=>{
 const published=publicOffer(offer);
 assert.equal(published.price,99);assert.equal(published.ml,500);assert.equal(published.checkedAt,offer.checkedAt);
 assert.equal(published.sourceKind,'imported');assert.equal('source' in published,false);assert.equal(offer.source,'https://old-import.example/bar');
 const official=publicOffer({...offer,sourceKind:'menu',source:'https://venue.example/menu.pdf'});
 assert.equal(official.sourceKind,'menu');assert.equal(official.source,'https://venue.example/menu.pdf');
 for(const source of [undefined,'https://private.ts.net/proof.png','https://gaute.beer/venue/one','javascript:alert(1)'])assert.equal(publicOffer({...offer,sourceKind:'menu',source}).sourceKind,'imported');
});
test('queues accept source-less imported beers while rejecting malformed optional metadata',()=>{
 const item={id:'beer',venueId:'bar',venue:'Bar',beer:'Pils',price:99,ml:500,condition:'Regular',note:'Meet outside',done:false,addedAt:'2026-10-16',rank:0};
 const operation={id:'add',itemId:'beer',type:'add',item};
 assert.equal(validOperation(operation),true);
 assert.equal(validOperation({...operation,item:{...item,source:null}}),false);
 assert.equal(validOperation({...operation,item:{...item,sourceKind:'verified'}}),false);
 const prior:PlannedBeer={...item,source:offer.source};const projected=publicPlannedBeer(prior);
 assert.equal(projected.note,prior.note);assert.equal(projected.sourceKind,'imported');assert.equal('source' in projected,false);assert.equal(prior.source,offer.source);
});
test('saved route projection removes inherited source metadata without changing stored observations',()=>{
 const plan={stops:[{venue:{id:'bar',name:'Bar',address:'Oslo',latitude:59.91,longitude:10.75,offers:[offer],reviewNotes:'Imported notes',evidenceUrl:'https://private.ts.net/evidence'},offer}],requestedStops:1};
 const projected=publicSavedPlan(plan) as typeof plan;
 assert.equal(projected.stops[0].offer.sourceKind,'imported');assert.equal(projected.stops[0].offer.source,undefined);
 assert.equal(projected.stops[0].venue.reviewNotes,undefined);assert.equal(projected.stops[0].venue.evidenceUrl,undefined);
 assert.deepEqual(projected.stops[0].venue.offers,[]);assert.equal(projected.stops[0].offer.price,99);
 assert.equal(plan.stops[0].offer.source,offer.source);assert.equal(plan.stops[0].venue.offers.length,1);
});
