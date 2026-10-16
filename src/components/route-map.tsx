import React,{useCallback,useEffect,useRef} from 'react';
import {View,Text,StyleSheet} from 'react-native';
import {Map,Camera,GeoJSONSource,Layer,Marker,TransformRequestManager,type CameraRef} from '@maplibre/maplibre-react-native';
import type {RoutePlace,RoutePlan} from '@/lib/routes';
import {venuePlace} from '@/lib/routes';
export type RouteMapProps={start:RoutePlace;end:RoutePlace;plan?:RoutePlan;onStop:(id:string)=>void};
TransformRequestManager.addHeader({id:'route-osm-identity',match:'^https://tile\\.openstreetmap\\.org/',name:'User-Agent',value:'GautesBeerCorner/1.0 (personal Oslo walking map)'});
const style={version:8 as const,sources:{base:{type:'raster' as const,tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,attribution:'© OpenStreetMap contributors'}},layers:[{id:'background',type:'background' as const,paint:{'background-color':'#F3F2E9'}},{id:'base',type:'raster' as const,source:'base'}]};
export default function RouteMap({start,end,plan,onStop}:RouteMapProps){
 const camera=useRef<CameraRef>(null);
 const fit=useCallback(()=>{
  const coords=plan?.walk.coordinates||[[start.longitude,start.latitude],[end.longitude,end.latitude]];
  camera.current?.fitBounds([Math.min(...coords.map(c=>c[0])),Math.min(...coords.map(c=>c[1])),Math.max(...coords.map(c=>c[0])),Math.max(...coords.map(c=>c[1]))],{padding:{top:35,bottom:35,left:35,right:35},duration:450});
 },[plan,start,end]);
 useEffect(()=>{fit();},[fit]);
 const points=[{place:start,label:'A'},...(plan?.stops||[]).map((s,i)=>({place:venuePlace(s.venue),label:String(i+1),venueId:s.venue.id})),{place:end,label:'B'}];
 return <View style={StyleSheet.absoluteFill} accessibilityLabel="Walking route map"><Map mapStyle={style} style={{flex:1}} onDidFinishLoadingMap={fit} attributionPosition={{bottom:4,left:4}}><Camera ref={camera} initialViewState={{center:[start.longitude,start.latitude],zoom:13}}/>{plan&&<GeoJSONSource id="walking-route" data={{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:plan.walk.coordinates}}}><Layer id="walking-line-outline" type="line" paint={{'line-color':'#FFFFFF','line-width':8}}/><Layer id="walking-line" type="line" paint={{'line-color':'#2679DC','line-width':5}}/></GeoJSONSource>}{points.map((p,i)=><Marker key={p.label+'-'+p.place.id} id={'route-'+i} lngLat={[p.place.longitude,p.place.latitude]} onPress={()=>{'venueId'in p&&onStop(p.venueId);}}><View accessible accessibilityLabel={p.label+': '+p.place.name} style={{minWidth:32,height:32,borderRadius:16,borderWidth:2,borderColor:'white',backgroundColor:p.label==='A'||p.label==='B'?'#2679DC':'#17382E',alignItems:'center',justifyContent:'center',elevation:3}}><Text style={{color:'white',fontWeight:'700'}}>{p.label}</Text></View></Marker>)}</Map></View>;
}
