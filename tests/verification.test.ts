import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('sourced facts survive guide refreshes; venue sources win and failed imports are atomic',async()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'gaute-verification-'));
  process.env.PILS_DATA_DIR=dir;
  const { db,saveVenue,catalogue }=await import('../server/db');
  const { importVerification }=await import('../server/verification');
  const venue={id:'one',name:'Guide name',address:'Old address',latitude:59.91,longitude:10.75,offers:[]};
  const date='2026-10-16T12:00:00Z',official='https://venue.example/hours',osm='https://www.openstreetmap.org/node/1';
  const entry={venueId:'one',name:venue.name,checkedAt:date,sources:[{url:official,kind:'official' as const,status:'checked' as const}],openingHours:{text:'Mon–Sat 16:00–03:00; Sun closed',source:official,sourceKind:'official' as const,checkedAt:date},corrections:{address:'New address'},correctionSource:official,notices:[{text:'Seasonal hours may differ.',source:official},{text:'Check the event programme.',source:official}]};
  try{
    saveVenue(venue);
    importVerification({observedAt:date,scope:['one'],entries:[entry]});
    importVerification({observedAt:date,scope:['one'],entries:[entry]});
    assert.equal(db.prepare('SELECT COUNT(*) n FROM venue_checks').get()?.n,1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM venue_facts').get()?.n,3);
    assert.equal(catalogue().venues[0].notices?.[0].text,'Seasonal hours may differ.\n\nCheck the event programme.');
    const later='2026-10-17T12:00:00Z';
    importVerification({observedAt:later,scope:['one'],entries:[{...entry,checkedAt:later,sources:[{url:osm,kind:'osm',status:'checked'}],openingHours:{text:'24/7',source:osm,sourceKind:'osm',checkedAt:later},corrections:undefined,notices:undefined}]});
    saveVenue(venue);
    assert.equal(catalogue().venues[0].address,'New address');
    saveVenue({...venue,id:'outside',name:'Wrong guide coordinates',latitude:58.1,longitude:7.9});
    assert.equal(catalogue().venues.length,1);
    importVerification({observedAt:date,scope:['outside'],entries:[{...entry,venueId:'outside',corrections:{latitude:59.92,longitude:10.76},notices:undefined}]});
    assert.equal(catalogue().venues.length,2);
    assert.equal(catalogue().venues.find(v=>v.id==='outside')?.latitude,59.92);
    assert.equal(catalogue().venues[0].openingHours?.text,entry.openingHours.text);
    assert.equal(catalogue().venues[0].openingHours?.source,official);
    assert.throws(()=>importVerification({observedAt:date,scope:['one','missing'],entries:[{...entry,corrections:{address:'Must roll back'}}]}));
    assert.equal(catalogue().venues[0].address,'New address');
    assert.throws(()=>importVerification({observedAt:date,scope:['one'],entries:[{...entry,sources:[{url:official,kind:'official',status:'unreachable'}]}]}),/lack checked/);
    assert.throws(()=>importVerification({observedAt:date,scope:['one'],entries:[{...entry,corrections:{website:'javascript:alert(1)'}}]}),/Invalid correction/);
    assert.equal(catalogue().venues[0].address,'New address');
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
