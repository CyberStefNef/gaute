import React,{useMemo,useState} from 'react';
import {View,FlatList,Pressable} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {router} from 'expo-router';
import {ArrowLeft,ArrowUpRight} from 'lucide-react-native';
import {Text} from '@/components/ui/text';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {useStore} from '@/lib/store';
export default function Directory(){
 const {catalogue}=useStore();const [query,setQuery]=useState(''),[pending,setPending]=useState(false);
 const venues=useMemo(()=>catalogue.venues.filter(v=>(!pending||!v.menuCheckedAt)&&`${v.name} ${v.address}`.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name)),[catalogue,pending,query]);
 const checked=catalogue.venues.filter(v=>v.menuCheckedAt).length;
 return <SafeAreaView className="flex-1 bg-background"><View className="px-5 pb-4"><Button variant="ghost" size="icon" accessibilityLabel="Back from directory" onPress={()=>router.back()}><ArrowLeft size={23} color="#17382E"/></Button><Text className="mt-3 text-3xl font-bold">The Oslo directory.</Text><Text className="mt-2 text-sm leading-6 text-muted-foreground">{catalogue.venues.length} places discovered · {checked} menu checks recorded. Coverage is a work in progress. An unpriced place has no confirmed beer price.</Text><Input className="mt-4" accessibilityLabel="Search venue directory" placeholder="Find a venue or street" value={query} onChangeText={setQuery}/><Button className="mt-3 self-start" variant={pending?'default':'outline'} onPress={()=>setPending(!pending)}><Text>{pending?'Showing checks still pending':'Show checks still pending'}</Text></Button></View><FlatList data={venues} keyExtractor={v=>v.id} contentContainerStyle={{paddingHorizontal:20,paddingBottom:24}} renderItem={({item:v})=><Pressable accessibilityRole="button" accessibilityLabel={'Review '+v.name} onPress={()=>router.push({pathname:'/venue/[id]',params:{id:v.id}})} className="mb-3 flex-row items-center gap-3 rounded-xl border border-border bg-white p-4"><View className="flex-1"><Text className="font-bold">{v.name}</Text><Text className="mt-1 text-xs text-muted-foreground">{v.address||'Address not confirmed'}</Text><Text className="mt-2 text-xs text-muted-foreground">{v.offers.some(o=>o.sourceKind==='menu')?'MENU PRICE CHECKED':v.menuCheckedAt?'CHECKED · PRICE UNCONFIRMED':'MENU CHECK PENDING'}{v.offers.length?'':' · UNPRICED'}</Text></View><ArrowUpRight size={17} color="#17382E"/></Pressable>} ListEmptyComponent={<Text className="py-8 text-center">No matching venues.</Text>}/></SafeAreaView>;
}
