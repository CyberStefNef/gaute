import React,{useState} from 'react';
import {View,Share,Platform} from 'react-native';
import {Users,Share2,ChevronDown,ChevronUp,RefreshCw} from 'lucide-react-native';
import {Text} from './ui/text';
import {Input} from './ui/input';
import {Button} from './ui/button';
import {useStore} from '@/lib/store';

export function SharedQueueControls(){
 const s=useStore(),[invite,setInvite]=useState(''),[expanded,setExpanded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[showLink,setShowLink]=useState(false);
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError(e instanceof TypeError?'Sharing unavailable. Check that the laptop is online.':e instanceof Error?e.message:'Could not connect');}finally{setBusy(false);}};
 async function share(){if(Platform.OS==='web'&&typeof navigator!=='undefined'&&!navigator.share){setShowLink(true);return;}await Share.share({message:s.shareUrl,url:s.shareUrl});}
 return <View className="mb-4 mt-2 rounded-2xl border border-border bg-card p-4">
  <View className="flex-row items-center justify-between gap-2"><Button variant="ghost" className="flex-1 justify-start px-0" accessibilityState={{expanded}} onPress={()=>setExpanded(!expanded)}><Users size={18} color="#17382E"/><Text>{s.shared?'Shared queue':'Plan with friends'}</Text>{expanded?<ChevronUp size={16} color="#737C75"/>:<ChevronDown size={16} color="#737C75"/>}</Button>{s.shared&&<Button variant="outline" size="sm" disabled={busy} onPress={()=>void run(share)}><Share2 size={15} color="#17382E"/><Text>Invite</Text></Button>}</View>
  {s.shared&&s.sharedStatus!=='synced'&&<Text className="mt-1 text-xs text-muted-foreground">{s.sharedStatus==='syncing'?'Syncing…':s.sharedError||'Offline · changes saved here'}{s.pendingChanges?' · '+s.pendingChanges+' pending':''}</Text>}
  {showLink&&s.shared&&<View className="mt-3 rounded-xl bg-background p-3"><Text selectable className="text-xs">{s.shareUrl}</Text><Text className="mt-2 text-xs text-muted-foreground">Anyone with this link can edit.</Text></View>}
  {expanded&&<View className="mt-3 gap-3"><Text className="text-xs leading-5 text-muted-foreground">Free sharing · laptop must stay online. Friends can edit in their browser.</Text>
   {s.shared?<View className="flex-row flex-wrap gap-2"><Button variant="outline" size="sm" disabled={busy} onPress={()=>void run(s.syncShared)}><RefreshCw size={14} color="#17382E"/><Text>Sync</Text></Button><Button variant="outline" size="sm" disabled={!!s.pendingChanges||busy} onPress={()=>void run(s.leaveShared)}><Text>Personal queue</Text></Button></View>:<Button disabled={busy||!s.ready} onPress={()=>void run(s.createShared)}><Text>{busy?'Connecting…':'Share Tonight’s queue'}</Text></Button>}
   <Input accessibilityLabel="Friend invite link" value={invite} onChangeText={setInvite} placeholder="Paste an invite link" autoCapitalize="none" autoCorrect={false} keyboardType="url"/>
   {!!invite&&<Button variant="outline" disabled={busy||!s.ready||!!s.pendingChanges} onPress={()=>void run(async()=>{await s.joinShared(invite);setInvite('');})}><Text>{busy?'Joining…':'Join queue'}</Text></Button>}
  </View>}
  {!!error&&<Text accessibilityRole="alert" className="mt-3 text-sm text-destructive">{error}</Text>}
 </View>;
}
