import React,{useEffect,useRef} from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type {RouteMapProps} from './route-map';
import {venuePlace} from '@/lib/routes';
export default function RouteMap({start,end,plan,onStop}:RouteMapProps){
 const root=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null),items=useRef<L.Layer[]>([]),callback=useRef(onStop);
 useEffect(()=>{callback.current=onStop;},[onStop]);
 useEffect(()=>{
  if(!root.current)return;
  const m=L.map(root.current,{zoomControl:false});L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin'}).addTo(m);map.current=m;
  const observer=new ResizeObserver(()=>m.invalidateSize());observer.observe(root.current);
  return()=>{observer.disconnect();m.remove();map.current=null;};
 },[]);
 useEffect(()=>{
  const m=map.current;if(!m)return;items.current.forEach(i=>i.remove());items.current=[];
  const coords=plan?.walk.coordinates||[[start.longitude,start.latitude],[end.longitude,end.latitude]];
  if(plan){const latlng=plan.walk.coordinates.map(([lon,lat])=>L.latLng(lat,lon));items.current.push(L.polyline(latlng,{color:'white',weight:8}).addTo(m),L.polyline(latlng,{color:'#2679DC',weight:5}).addTo(m));}
  const points=[{place:start,label:'A'},...(plan?.stops||[]).map((s,i)=>({place:venuePlace(s.venue),label:String(i+1),venueId:s.venue.id})),{place:end,label:'B'}];
  for(const p of points){const marker=document.createElement('button');marker.type='button';marker.textContent=p.label;marker.setAttribute('aria-label',p.label+': '+p.place.name);Object.assign(marker.style,{width:'34px',height:'34px',borderRadius:'50%',border:'2px solid white',background:p.label==='A'||p.label==='B'?'#2679DC':'#6A0DAD',color:'white',fontWeight:'700',cursor:'pointer',boxShadow:'0 2px 5px #0003'});marker.onclick=()=>{'venueId'in p&&callback.current(p.venueId);};items.current.push(L.marker([p.place.latitude,p.place.longitude],{keyboard:false,icon:L.divIcon({html:marker,className:'route-marker',iconSize:[34,34],iconAnchor:[17,17]})}).addTo(m));}
  m.fitBounds(L.latLngBounds(coords.map(([lon,lat])=>L.latLng(lat,lon))),{padding:[35,35],maxZoom:16});
 },[start,end,plan]);
 return <div ref={root} aria-label="Walking route map" style={{position:'absolute',inset:0,zIndex:0}}/>;
}
