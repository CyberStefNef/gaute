import {perHalf,type Venue,type Offer} from './domain';
export type MapPoint={venue:Venue;offer:Offer};
export type Bounds=[number,number,number,number];
// A screen-sized Mercator grid keeps dense areas readable and retains the cheapest offer.
export function groupMapPoints(points:MapPoint[],zoom:number,selected?:string,bounds?:Bounds){
 const groups=new Map<string,{point:MapPoint;count:number}>();const scale=512*2**zoom;
 const marginX=bounds?(bounds[2]-bounds[0])*0.2:0,marginY=bounds?(bounds[3]-bounds[1])*0.2:0;
 for(const point of [...points].sort((a,b)=>perHalf(a.offer)-perHalf(b.offer))){
  const lat=point.venue.latitude,lon=point.venue.longitude;
  if(lat===null||lon===null||!Number.isFinite(lat)||!Number.isFinite(lon))continue;
  if(bounds&&(lon<bounds[0]-marginX||lon>bounds[2]+marginX||lat<bounds[1]-marginY||lat>bounds[3]+marginY))continue;
  const sine=Math.sin(Math.max(-85,Math.min(85,lat))*Math.PI/180);
  const x=(lon+180)/360*scale,y=(0.5-Math.log((1+sine)/(1-sine))/(4*Math.PI))*scale;
  const key=Math.floor(x/56)+':'+Math.floor(y/56),group=groups.get(key);
  if(group){group.count++;if(point.venue.id===selected)group.point=point;}
  else groups.set(key,{point,count:1});
 }
 return [...groups.values()].sort((a,b)=>Number(a.point.venue.id===selected)-Number(b.point.venue.id===selected));
}
