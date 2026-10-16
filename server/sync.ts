import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { db,saveVenue,catalogue } from './db';
import { extractLiteral } from './extract';
import { syncMenus } from './menus';
const origin='https://www.pilsguiden.no';
export async function fetchPage(url:string) {
  const r=await fetch(url,{headers:{'User-Agent':'PilsOsloPersonal/1.0 (private personal price reader)'},signal:AbortSignal.timeout(25000)});
  if(!r.ok)throw new Error(`${r.status}: ${url}`);
  const text=await r.text();
  db.prepare('INSERT OR REPLACE INTO fetches VALUES(?,?,?,?)').run(url,new Date().toISOString(),createHash('sha256').update(text).digest('hex'),r.status);
  return text;
}
export async function sync(force=false) {
  const list=extractLiteral(await fetchPage(origin+'/liste/oslo'),'bars:') as {slug:string}[];
  if(!Array.isArray(list)||list.length<100) throw new Error('Unexpectedly small venue list; keeping previous database');
  let done=0,failures=0;
  // Two workers, paced requests, six-hour detail cache. Keep successful existing rows on failure.
  const queue=[...new Map(list.map(x=>[x.slug,x])).values()];
  await Promise.all([0,1].map(async()=>{for(;;){const item=queue.shift();if(!item)break;
    const url=origin+'/bar/'+encodeURIComponent(item.slug);
    const cached=db.prepare('SELECT fetched_at FROM fetches WHERE url=?').get(url) as {fetched_at:string}|undefined;
    if(!force&&cached&&Date.now()-Date.parse(cached.fetched_at)<6*3600000&&db.prepare('SELECT id FROM venues WHERE id IN (SELECT venue_id FROM offers WHERE source=?)').get(url))continue;
    try {const bar=extractLiteral(await fetchPage(url),'barObj:') as any;
      if(!bar?.id||!Array.isArray(bar.prices)||!(bar.size>0))throw new Error('Invalid bar data');
      const beer=/^\d+$/.test(String(bar.brewery))?'House beer (brand unconfirmed)':String(bar.brewery||'House beer (brand unconfirmed)');
      saveVenue({id:String(bar.id),name:bar.name,address:bar.address,latitude:Number.isFinite(bar.latitude)&&bar.latitude!==0?bar.latitude:null,longitude:Number.isFinite(bar.longitude)&&bar.longitude!==0?bar.longitude:null,offers:bar.prices.filter((p:any)=>p.price>0).map((p:any)=>({id:'guide-'+p.id,beer,price:p.price,ml:Math.round(bar.size*1000),checkedAt:p.price_checked,condition:p.valid||'Condition unknown — check venue',source:url,sourceKind:'guide'}))});
      done++;if(done%30===0)console.log(`Imported ${done} venues`);
    }catch(e){failures++;console.error('Keeping prior data:',item.slug,String(e));}
    await new Promise(r=>setTimeout(r,600));
  }}));
  await syncMenus(fetchPage);
  if(failures===0)db.prepare("INSERT OR REPLACE INTO meta VALUES('lastSync',?)").run(new Date().toISOString());
  const result=catalogue();writeFileSync('src/data/catalogue.json',JSON.stringify(result));
  console.log(JSON.stringify({imported:done,failed:failures,venues:result.venues.length,offers:result.venues.reduce((n,v)=>n+v.offers.length,0)}));
  return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)sync(process.argv.includes('--force')).catch(e=>{console.error(e);process.exitCode=1;});
