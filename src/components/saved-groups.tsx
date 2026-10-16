import React,{useState} from 'react';
import {View} from 'react-native';
import {ChevronDown,ChevronUp,Users} from 'lucide-react-native';
import {useStore} from '@/lib/store';
import {Button} from './ui/button';
import {Text} from './ui/text';

export default function SavedGroups(){
 const {savedGroups,shared,pendingChanges,joinShared}=useStore();
 const [expanded,setExpanded]=useState(!shared),[busy,setBusy]=useState(''),[error,setError]=useState('');
 if(!savedGroups.length)return null;
 async function open(invite:string){
  setBusy(invite);setError('');
  try{await joinShared(invite);}catch(e){setError(e instanceof Error?e.message:'Could not open this group.');}
  finally{setBusy('');}
 }
 return <View className="mb-4 rounded-2xl border border-border bg-card p-4"><Button variant="ghost" className="w-full justify-start px-0" accessibilityState={{expanded}} onPress={()=>setExpanded(!expanded)}><Users size={17} color="#17382E"/><Text>Your groups · {savedGroups.length}</Text>{expanded?<ChevronUp size={15} color="#737C75"/>:<ChevronDown size={15} color="#737C75"/>}</Button>{expanded&&<View className="mt-2 gap-2">{savedGroups.map(group=><Button key={group.invite} variant="outline" className="h-auto min-h-12 items-start justify-start py-3" accessibilityLabel={'Open saved group '+group.label} disabled={group.current||!!busy||!!pendingChanges} onPress={()=>void open(group.invite)}><View className="flex-1 gap-1"><Text className="font-semibold">{group.label}</Text><Text className="text-xs text-muted-foreground">{group.current?'Current group':busy===group.invite?'Opening…':group.memberName}</Text></View></Button>)}{!!pendingChanges&&<Text className="text-xs text-muted-foreground">Sync pending edits before switching groups.</Text>}</View>}{!!error&&<Text accessibilityRole="alert" className="mt-2 text-sm text-destructive">{error}</Text>}</View>;
}
