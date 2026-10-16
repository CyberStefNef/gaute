import React,{useEffect,useRef,useState,useMemo} from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type {MapProps} from './beer-map';
import {money,perHalf} from '@/lib/domain';
import {groupMapPoints,type Bounds} from '@/lib/map-points';
export default function BeerMap({points,onSelect,focus,selected,location,target,onDismiss}:MapProps){
  const root=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null),markers=useRef<L.Marker[]>([]),userMarker=useRef<L.CircleMarker|null>(null),callback=useRef(onSelect);
  const dismiss=useRef(onDismiss);
  const targetMarker=useRef<L.Marker|null>(null);
  const [viewport,setViewport]=useState<{zoom:number;bounds?:Bounds}>({zoom:12});
  const groups=useMemo(()=>groupMapPoints(points,viewport.zoom-1,selected,viewport.bounds),[points,viewport,selected]);
  useEffect(()=>{callback.current=onSelect;dismiss.current=onDismiss;},[onSelect,onDismiss]);
  useEffect(()=>{
    if(!root.current)return;
    const m=L.map(root.current,{zoomControl:false}).setView([59.908,10.741],12);
    m.createPane('user-position').style.zIndex='650';
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors',maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin'}).addTo(m);map.current=m;
    const changed=()=>{const b=m.getBounds();setViewport({zoom:m.getZoom(),bounds:[b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]});};m.on('moveend',changed);m.on('click',()=>dismiss.current?.());changed();
    const observer=new ResizeObserver(()=>m.invalidateSize());observer.observe(root.current);
    return()=>{observer.disconnect();m.remove();map.current=null;};
  },[]);
  useEffect(()=>{
    if(!map.current)return;markers.current.forEach(m=>m.remove());
    markers.current=groups.map(({point:{venue,offer},count})=>{
      const button=document.createElement('button');button.type='button';button.textContent=money(perHalf(offer));
      button.setAttribute('aria-label',venue.name+' '+button.textContent+' NOK per half litre'+(count>1?', '+count+' nearby places, tap to zoom':''));
      Object.assign(button.style,{position:'relative',border:'2px solid white',background:venue.id===selected?'#FFD700':'#6A0DAD',color:venue.id===selected?'#6A0DAD':'white',borderRadius:'22px',height:'38px',minWidth:'46px',fontWeight:'700',fontSize:'12px',cursor:'pointer',boxShadow:'0 2px 6px #6A0DAD30'});
      if(count>1){const badge=document.createElement('span');badge.textContent='+';Object.assign(badge.style,{position:'absolute',right:'-7px',top:'-7px',fontSize:'9px',color:'#6A0DAD',background:'#FFD700',borderRadius:'8px',padding:'1px 3px'});button.appendChild(badge);}
      L.DomEvent.disableClickPropagation(button);
      button.onclick=()=>{callback.current(venue.id);if(count>1)map.current?.flyTo([venue.latitude!,venue.longitude!],Math.min(18,map.current.getZoom()+1.3));};
      return L.marker([venue.latitude!,venue.longitude!],{keyboard:false,zIndexOffset:venue.id===selected?1000:0,icon:L.divIcon({html:button,className:'beer-price',iconSize:[46,38],iconAnchor:[23,19]})}).addTo(map.current!);
    });
  },[groups,selected]);
  useEffect(()=>{if(focus)map.current?.flyTo([focus.latitude,focus.longitude],14);},[focus]);
  useEffect(()=>{userMarker.current?.remove();if(location&&map.current)userMarker.current=L.circleMarker([location.latitude,location.longitude],{pane:'user-position',radius:8,color:'white',weight:3,fillColor:'#2679DC',fillOpacity:1}).addTo(map.current);},[location]);
  useEffect(()=>{targetMarker.current?.remove();if(target&&target.latitude!=null&&target.longitude!=null&&map.current){const label=document.createElement('span');label.textContent=target.name;Object.assign(label.style,{display:'block',whiteSpace:'nowrap',padding:'8px',borderRadius:'18px',border:'2px solid white',background:'#FFD700',color:'#6A0DAD',fontWeight:'700'});targetMarker.current=L.marker([target.latitude,target.longitude],{keyboard:false,zIndexOffset:2000,icon:L.divIcon({html:label,className:'venue-target'})}).addTo(map.current);}},[target]);
  return <div ref={root} aria-label="Oslo beer price map" style={{position:'absolute',inset:0,zIndex:0}}/>;
}
