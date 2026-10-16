import React,{useState,useEffect} from 'react';
import {View,Platform} from 'react-native';
import {useLocalSearchParams,router} from 'expo-router';
import {Text} from '@/components/ui/text';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import {useStore} from '@/lib/store';
import {joinParameters} from '@/lib/shared-queue';
import {parseInvite} from '@/lib/shared-protocol';
export default function JoinQueue(){
 const params=useLocalSearchParams<{session?:string;route?:string;'#'?:string}>(),s=useStore(),[name,setName]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [hash,setHash]=useState(()=>Platform.OS!=='web'||typeof window==='undefined'?'':window.location.hash);
 useEffect(()=>{if(Platform.OS!=='web'||typeof window==='undefined')return;const update=()=>setHash(window.location.hash);update();window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update);},[]);
 const {session,route}=joinParameters(params,hash);
 let restored=false;
 try{if(s.ready&&s.shared&&session){const current=parseInvite(s.shareUrl),invite=parseInvite(session);restored=current.token===invite.token&&current.baseUrl===invite.baseUrl;}}catch{}
 useEffect(()=>{if(!restored||busy)return;if(route)router.replace({pathname:'/route',params:{saved:route}});else router.replace({pathname:'/',params:{view:'tonight'}});},[restored,busy,route]);
 if(restored&&!busy)return <View className="flex-1 justify-center bg-background p-7"><Text>Opening your group…</Text></View>;
 return <View className="flex-1 justify-center gap-5 bg-background p-7"><Text className="text-3xl font-bold">Join the beer queue</Text><Text className="text-sm leading-6">Anyone with this invite can add, reorder, tick off and edit notes. Your personal queue is kept separately.</Text><Input accessibilityLabel="Your name for this group" placeholder="Your name" value={name} onChangeText={setName} maxLength={40} autoCorrect={false}/><Button disabled={!s.ready||busy||!!s.pendingChanges} onPress={()=>{setBusy(true);setError('');void s.joinShared(session||'',name.trim()||undefined).then(()=>route?router.replace({pathname:'/route',params:{saved:route}}):router.replace({pathname:'/',params:{view:'tonight'}})).catch(e=>setError(e instanceof Error?e.message:'Could not join this group.')).finally(()=>setBusy(false));}}><Text>{busy?'Joining…':'Join queue'}</Text></Button>{!!s.pendingChanges&&<Text className="text-sm text-muted-foreground">Sync pending changes before joining another group.</Text>}{!!error&&<Text accessibilityRole="alert" className="text-sm text-destructive">{error}</Text>}<Button variant="ghost" onPress={()=>router.replace('/')}><Text>Back to my beers</Text></Button></View>;
}
