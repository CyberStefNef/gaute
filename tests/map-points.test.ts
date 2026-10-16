import {test} from 'node:test';import assert from 'node:assert/strict';
import {groupMapPoints,type MapPoint} from '../src/lib/map-points';
const p=(id:string,price:number,longitude=10.75):MapPoint=>({venue:{id,name:id,address:'Oslo',latitude:59.91,longitude,offers:[]},offer:{id,price,ml:500,beer:'Pils',condition:'regular',source:'https://example.org',sourceKind:'menu',checkedAt:'2026-10-16'}});
test('dense markers keep the lowest price and account for every nearby place',()=>{const groups=groupMapPoints([p('expensive',100),p('cheap',55),p('far',80,10.9)],12);assert.equal(groups.length,2);assert.equal(groups.reduce((n,g)=>n+g.count,0),3);assert.equal(groups.find(g=>g.count===2)?.point.venue.id,'cheap');});
test('map selection stays visible and viewport omits offscreen markers',()=>{const groups=groupMapPoints([p('selected',100),p('cheap',55),p('far',80,10.9)],12,'selected',[10.74,59.90,10.76,59.92]);assert.equal(groups.length,1);assert.equal(groups[0].point.venue.id,'selected');assert.equal(groups[0].count,2);});

test('nearby labels merge across grid boundaries without losing the cheapest price',()=>{
 const scale=512*2**12;
 const boundary=(Math.floor((10.75+180)/360*scale/66)+1)*66/scale*360-180;
 const groups=groupMapPoints([p('left',90,boundary-0.00001),p('right',60,boundary+0.00001)],12);
 assert.equal(groups.length,1);assert.equal(groups[0].point.venue.id,'right');assert.equal(groups[0].count,2);
});
