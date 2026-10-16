import React from 'react';
import {View,Pressable} from 'react-native';
import {router} from 'expo-router';
import {Plus,Check,ArrowUpRight} from 'lucide-react-native';
import {Text} from './ui/text';
import {Button} from './ui/button';
import {useStore} from '@/lib/store';
import {money,perHalf,type Venue,type Offer} from '@/lib/domain';
export function VenueCard({venue,offer,compact=false,distance}:{venue:Venue;offer:Offer;compact?:boolean;distance?:number}){
  const {add,plan}=useStore();const count=plan.filter(p=>p.venueId===venue.id).length;
  return <View className="rounded-2xl border border-border bg-card p-4"><View className="flex-row items-start gap-3"><Pressable accessibilityRole="button" accessibilityLabel={'Details for '+venue.name} onPress={()=>router.push({pathname:'/venue/[id]',params:{id:venue.id}})} className="flex-1"><View className="flex-row items-center gap-1"><Text className="text-xs uppercase tracking-widest text-muted-foreground">{offer.sourceKind==='menu'?'Menu checked':'Guide reported'}{distance!==undefined?' · '+(distance<1?Math.round(distance*1000)+' m':distance.toFixed(1)+' km'):''}</Text><ArrowUpRight size={12} color="#737C75"/></View><Text numberOfLines={2} className="mt-1 text-lg font-bold leading-6">{venue.name}</Text><Text numberOfLines={1} className="mt-1 text-sm text-muted-foreground">{offer.beer}</Text></Pressable><View className="items-end"><Text className="text-3xl font-bold tracking-tight">{money(perHalf(offer))}<Text className="text-sm font-normal"> kr</Text></Text><Text className="text-xs text-muted-foreground">per 0.5 L</Text></View></View><View className="mt-3 flex-row items-center justify-between gap-3"><View className="flex-1"><Text className="text-xs text-muted-foreground">Pay {money(offer.price)} kr · {offer.ml/1000} L</Text>{!compact&&<Text numberOfLines={2} className="mt-1 text-xs text-muted-foreground">{offer.condition}</Text>}</View><Button size="sm" accessibilityLabel={'Add '+offer.beer+' at '+venue.name+' to tonight'} onPress={()=>add(venue,offer)}><Plus size={15} color="white"/><Text>Tonight{count?' · '+count:''}</Text>{count>0&&<Check size={12} color="#F1C75B"/>}</Button></View></View>;
}
