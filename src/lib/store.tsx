import React,{createContext,useContext,useState,useEffect,useCallback,useMemo,useRef} from 'react';
import { AppState,Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import type { Catalogue,Venue,Offer,PlannedBeer } from './domain';
import {readState,writeState} from './storage';
import seed from '../data/catalogue.json';
type Store={catalogue:Catalogue;plan:PlannedBeer[];ready:boolean;refreshing:boolean;message:string;refresh:()=>Promise<void>;add:(v:Venue,o:Offer)=>void;toggle:(id:string)=>void;remove:(id:string)=>void;note:(id:string,note:string)=>void;move:(id:string,delta:number)=>void;clearDone:()=>void};
const C=createContext<Store|null>(null);
export function StoreProvider({children}:{children:React.ReactNode}){
  const [catalogue,setCatalogue]=useState<Catalogue>(seed as unknown as Catalogue),[plan,setPlan]=useState<PlannedBeer[]>([]),[ready,setReady]=useState(false),[refreshing,setRefreshing]=useState(false),[message,setMessage]=useState('Saved prices');
  const inFlight=useRef(false),writes=useRef(Promise.resolve());
  useEffect(()=>{let live=true;Promise.all([readState<Catalogue>('catalogue'),readState<PlannedBeer[]>('plan')]).then(([c,p])=>{if(!live)return;if(c?.venues?.length)setCatalogue(c);if(Array.isArray(p))setPlan(p);}).catch(()=>{if(live)setMessage('Using bundled prices');}).finally(()=>{if(live)setReady(true);});return()=>{live=false;};},[]);
  useEffect(()=>{if(ready)writes.current=writes.current.catch(()=>{}).then(()=>writeState('plan',plan)).catch(()=>setMessage('Could not save checklist — try again'));},[plan,ready]);
  const refresh=useCallback(async()=>{
    if(inFlight.current)return;inFlight.current=true;setRefreshing(true);
    try{
      const base=Platform.OS==='web'?'http://127.0.0.1:4783':Constants.expoConfig?.extra?.apiUrl;
      const r=await fetch(base+'/api/catalogue',{signal:AbortSignal.timeout(12000)});if(!r.ok)throw new Error('Unavailable');
      const c=await r.json() as Catalogue;
      if(!Array.isArray(c.venues)||!c.venues.length||!c.venues.every(v=>v.id&&v.name&&Array.isArray(v.offers)&&v.offers.every(o=>o.price>0&&o.ml>0)))throw new Error('Invalid data');
      await writeState('catalogue',c);setCatalogue(c);setMessage('Prices synced');
    }catch{setMessage('Offline · saved prices');}finally{inFlight.current=false;setRefreshing(false);}
  },[]);
  useEffect(()=>{if(!ready)return;const initial=setTimeout(()=>void refresh(),0);const timer=setInterval(()=>void refresh(),5*60000);const sub=AppState.addEventListener('change',s=>{if(s==='active')void refresh();});return()=>{clearTimeout(initial);clearInterval(timer);sub.remove();};},[ready,refresh]);
  const add=useCallback((v:Venue,o:Offer)=>{setPlan(p=>[...p,{id:Date.now().toString(36)+Math.random().toString(36).slice(2,8),venueId:v.id,venue:v.name,beer:o.beer,price:o.price,ml:o.ml,done:false,note:'',condition:o.condition,source:o.source,addedAt:new Date().toISOString()}]);if(Platform.OS!=='web')void Haptics.selectionAsync();},[]);
  const value=useMemo<Store>(()=>({catalogue,plan,ready,refreshing,message,refresh,add,toggle:id=>setPlan(p=>p.map(x=>x.id===id?{...x,done:!x.done}:x)),remove:id=>setPlan(p=>p.filter(x=>x.id!==id)),note:(id,note)=>setPlan(p=>p.map(x=>x.id===id?{...x,note}:x)),move:(id,d)=>setPlan(p=>{const a=[...p],i=a.findIndex(x=>x.id===id),j=i+d;if(i<0||j<0||j>=a.length)return p;[a[i],a[j]]=[a[j],a[i]];return a;}),clearDone:()=>setPlan(p=>p.filter(x=>!x.done))}),[catalogue,plan,ready,refreshing,message,refresh,add]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
export function useStore(){const v=useContext(C);if(!v)throw new Error('StoreProvider missing');return v;}
