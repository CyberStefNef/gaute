import React,{useState,useEffect} from 'react';
import {View,Platform} from 'react-native';
import {useLocalSearchParams,router} from 'expo-router';
import {Text} from '@/components/ui/text';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import {useStore} from '@/lib/store';
import * as Linking from 'expo-linking';
import {queueJoinTarget} from '@/lib/app-links';
import {openQueueInApp} from '@/lib/link-actions';
import {parseInvite} from '@/lib/shared-protocol';
export default function JoinQueue(){
 const params=useLocalSearchParams<{invite?:string;session?:string;view?:string;route?:string;'#'?:string}>(),s=useStore(),[name,setName]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const nativeURL=Linking.useLinkingURL();
 const [hash,setHash]=useState(()=>Platform.OS!=='web'||typeof window==='undefined'?'':window.location.hash);
 useEffect(()=>{if(Platform.OS!=='web'||typeof window==='undefined')return;const update=()=>setHash(window.location.hash);update();window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update);},[]);
 let target:ReturnType<typeof queueJoinTarget>|undefined,linkError='';
 try{target=queueJoinTarget(params,hash,Platform.OS==='web'?null:nativeURL);}catch(e){if(params.invite||params.session||params.view||hash)linkError=e instanceof Error?e.message:'Invalid invite link.';}
 const invite=target?.invite||'',route=target?.route||'',viewer=target?.viewer||false;
 let restored=false;
 try{if(s.ready&&s.shared&&target){const current=parseInvite(s.shareUrl),target=parseInvite(invite);restored=current.token===target.token&&current.baseUrl===target.baseUrl;}}catch{}
 useEffect(()=>{if(!restored||busy)return;if(route)router.replace({pathname:'/route',params:{saved:route}});else router.replace({pathname:'/',params:{view:'tonight'}});},[restored,busy,route]);
 if(restored&&!busy)return <View className="flex-1 justify-center bg-background p-7"><Text>Opening your group…</Text></View>;
 return <View className="flex-1 justify-center gap-5 bg-background p-7"><Text className="text-3xl font-bold">{viewer?'View the beer queue':'Join the beer queue'}</Text><Text className="text-sm leading-6">{viewer?'See this group’s queue, current bar and saved routes. Changes appear live.':'Anyone with this invite can add, reorder, tick off and edit notes. Your personal queue is kept separately.'}</Text>{!viewer&&<Input accessibilityLabel="Your name for this group" placeholder="Your name" value={name} onChangeText={setName} maxLength={40} autoCorrect={false}/>}{Platform.OS==='web'&&target&&<Button variant="outline" accessibilityLabel="Open this queue in the Android app" onPress={()=>{setError('');void openQueueInApp(invite).catch(()=>setError('Install the Android app, then open this link again.'));}}><Text>Open in app</Text></Button>}<Button disabled={!target||!s.ready||busy||!!s.pendingChanges} onPress={()=>{setBusy(true);setError('');void s.joinShared(invite,viewer?undefined:name.trim()||undefined).then(()=>route?router.replace({pathname:'/route',params:{saved:route}}):router.replace({pathname:'/',params:{view:'tonight'}})).catch(e=>setError(e instanceof Error?e.message:'Could not join this group.')).finally(()=>setBusy(false));}}><Text>{busy?(viewer?'Opening…':'Joining…'):(viewer?'View queue':'Join queue')}</Text></Button>{!!s.pendingChanges&&<Text className="text-sm text-muted-foreground">Sync pending changes before joining another group.</Text>}{!!(error||linkError)&&<Text accessibilityRole="alert" className="text-sm text-destructive">{error||linkError}</Text>}<Button variant="ghost" onPress={()=>router.replace('/')}><Text>Back to my beers</Text></Button></View>;
}
