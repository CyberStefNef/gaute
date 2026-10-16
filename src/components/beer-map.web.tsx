import React,{useEffect,useRef} from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type {MapProps} from './beer-map';
import {money,perHalf} from '@/lib/domain';
// The browser preview uses a 2D renderer; Android uses native MapLibre.
export default function BeerMap({points,onSelect,focus,selected}:MapProps){
  const root=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null),markers=useRef<L.Marker[]>([]),callback=useRef(onSelect);
  useEffect(()=>{callback.current=onSelect;},[onSelect]);
  useEffect(()=>{if(!root.current)return;const m=L.map(root.current,{zoomControl:false}).setView([59.918,10.753],13);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:19}).addTo(m);map.current=m;const observer=new ResizeObserver(()=>m.invalidateSize());observer.observe(root.current);return()=>{observer.disconnect();m.remove();map.current=null;};},[]);
  useEffect(()=>{if(!map.current)return;markers.current.forEach(m=>m.remove());markers.current=points.filter(p=>p.venue.latitude&&p.venue.longitude).map(({venue,offer})=>{const button=document.createElement('button');button.type='button';button.textContent=money(perHalf(offer));button.setAttribute('aria-label',venue.name+' '+button.textContent+' NOK per half litre');Object.assign(button.style,{border:'2px solid white',background:venue.id===selected?'#E8B94A':'#17382E',color:venue.id===selected?'#17382E':'white',borderRadius:'22px',height:'38px',minWidth:'44px',fontWeight:'700',fontSize:'12px',cursor:'pointer',boxShadow:'0 2px 6px #17382e30'});button.onclick=()=>callback.current(venue.id);return L.marker([venue.latitude!,venue.longitude!],{icon:L.divIcon({html:button,className:'beer-price',iconSize:[44,38],iconAnchor:[22,19]})}).addTo(map.current!);});},[points,selected]);
  useEffect(()=>{if(focus)map.current?.flyTo([focus.latitude,focus.longitude],14);},[focus]);
  return <div ref={root} aria-label="Oslo beer price map" style={{position:'absolute',inset:0,zIndex:0}}/>;
}
