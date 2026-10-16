import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseStops,corridorStops,metresFromPath,planBeerRoute,walkingDirectionsUrl,withinOslo,type RouteStop,type WalkingClient,type WalkingMatrix} from '../src/lib/routes';
import type {Venue} from '../src/lib/domain';
const venue=(id:string,price:number,latitude=59.91,longitude=10.75):Venue=>({id,name:'Bar '+id,address:'Oslo',latitude,longitude,offers:[{id,beer:'Pils',price,ml:500,checkedAt:'2026-10-16',condition:'Regular menu price',source:'https://example.org',sourceKind:'menu'}]});
const candidates=[venue('cheap',50),venue('mid',70),venue('dear',100)].map(venue=>({venue,offer:venue.offers[0]}));
const matrix=(durations:(number|null)[][]):WalkingMatrix=>({durations,distances:durations});
test('walking-time budget excludes a cheap but unreachable detour and selects the cheapest feasible pair',()=>{
 const m=matrix([[0,200,30,35,100],[200,0,200,200,200],[30,200,0,20,70],[35,200,20,0,65],[100,200,70,65,0]]);
 assert.deepEqual(chooseStops(candidates,m,2,140).sort(),[1,2]);
 assert.deepEqual(chooseStops(candidates,m,1,140),[1]);
});
test('uses directed walking costs and finds the efficient stop order without duplicates',()=>{
 const m=matrix([[0,20,10,200,100],[100,0,100,100,10],[100,10,0,100,20],[200,100,100,0,200],[100,100,100,200,0]]);
 assert.deepEqual(chooseStops(candidates,m,2,35),[1,0]);
 assert.equal(new Set(chooseStops(candidates,m,5,1000)).size,3);
});
test('unreachable/null routes and impossible budgets never produce a stop',()=>{
 const m=matrix([[0,null,200],[null,0,null],[200,null,0]]);
 assert.deepEqual(chooseStops(candidates.slice(0,1),m,1,1000),[]);
});
test('corridor follows a bent walking path rather than its straight endpoint chord',()=>{
 const walk={coordinates:[[10.73,59.91],[10.73,59.92],[10.75,59.92]] as [number,number][],distance:2000,duration:1600};
 assert.ok(metresFromPath({latitude:59.9199,longitude:10.74},walk.coordinates)<20);
 assert.ok(metresFromPath({latitude:59.915,longitude:10.74},walk.coordinates)>400);
 assert.deepEqual(corridorStops([venue('near',70,59.9199,10.74),venue('far',40,59.915,10.74)],walk,new Date(),0).map(s=>s.venue.id),['near']);
});
test('uses authoritative menu pricing and keeps the actual-500ml preference',()=>{
 const v=venue('menu',120);v.offers.push({...v.offers[0],id:'guide-cheap',price:20,sourceKind:'guide'});
 v.offers[0].ml=400;
 const walk={coordinates:[[10.74,59.91],[10.76,59.91]] as [number,number][],distance:1000,duration:800};
 assert.equal(corridorStops([v],walk,new Date(),10)[0].offer.price,120);
 assert.equal(corridorStops([v],walk,new Date(),10,true).length,0);
});
test('final foot route is rechecked against budget and removes stops if snapping adds unexpected time',async()=>{
 const start={id:'a',name:'A',latitude:59.91,longitude:10.74},end={id:'b',name:'B',latitude:59.91,longitude:10.76};
 let calls=0;
 const direct={coordinates:[[10.74,59.91],[10.76,59.91]] as [number,number][],distance:1000,duration:800};
 const client:WalkingClient={walk:async()=>{calls++;return calls===1?direct:{...direct,duration:2000};},matrix:async()=>matrix([[0,400,800],[400,0,400],[800,400,0]])};
 const result=await planBeerRoute({start,end,venues:[venue('x',60)],stopCount:1,maxExtraMinutes:5},client);
 assert.equal(result.stops.length,0);assert.equal(result.walk.duration,800);assert.equal(calls,2);
});
test('route request fails clearly without a walking service and directions keep walking mode and waypoint order',async()=>{
 const start={id:'a',name:'A',latitude:59.91,longitude:10.74},end={id:'b',name:'B',latitude:59.92,longitude:10.76};
 const client:WalkingClient={walk:async()=>{throw new Error('Offline');},matrix:async()=>{throw new Error('not reached');}};
 await assert.rejects(planBeerRoute({start,end,venues:[],stopCount:3,maxExtraMinutes:10},client),/Offline/);
 assert.equal(withinOslo({latitude:0,longitude:0}),false);
 const u=new URL(walkingDirectionsUrl({start,end,stops:candidates.slice(0,2) as RouteStop[],walk:{coordinates:[],distance:0,duration:0},direct:{coordinates:[],distance:0,duration:0},considered:2,requestedStops:2,maxExtraSeconds:600}));
 assert.equal(u.searchParams.get('travelmode'),'walking');assert.equal(u.searchParams.get('waypoints')?.split('|').length,2);
});
