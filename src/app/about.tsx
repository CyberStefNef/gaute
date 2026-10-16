import React,{useState} from 'react';
import {View,ScrollView,Linking,Platform} from 'react-native';
import {router} from 'expo-router';
import {SafeAreaView} from 'react-native-safe-area-context';
import * as Updates from 'expo-updates';
import Constants from 'expo-constants';
import {ArrowLeft,Download,ExternalLink} from 'lucide-react-native';
import {Text} from '@/components/ui/text';import {Button} from '@/components/ui/button';
import {useStore} from '@/lib/store';
import {needsSyncNotice} from '@/lib/copy';
import {SHARED_BASE_URL} from '@/lib/shared-protocol';
export default function About(){
 const version=Constants.expoConfig?.version||'1.1.2';
 const {catalogue,refresh,refreshing,message}=useStore();const [updating,setUpdating]=useState(false),[status,setStatus]=useState(''),[downloaded,setDownloaded]=useState(false);
 async function check(){if(Platform.OS==='web'||!Updates.isEnabled){setStatus('App updates require the installed APK.');return;}setUpdating(true);try{const r=await Updates.checkForUpdateAsync();if(r.isAvailable){await Updates.fetchUpdateAsync();setDownloaded(true);setStatus('Update ready.');}else setStatus('Up to date.');}catch{setStatus('Updates unavailable. Check your connection and try again.');}finally{setUpdating(false);}}
 return <SafeAreaView className="flex-1 bg-background"><View className="px-4 py-2"><Button variant="ghost" size="icon" accessibilityLabel="Back" onPress={()=>router.back()}><ArrowLeft size={23} color="#6A0DAD"/></Button></View><ScrollView contentContainerStyle={{padding:24,paddingTop:10}}>
  <Text className="text-3xl font-bold">Sources & updates</Text>
  <View className="mt-6 rounded-2xl border border-border bg-white p-5"><Text className="text-lg font-bold">Prices</Text><Text className="mt-3 text-sm leading-6">{catalogue.venues.length} venues</Text><Text className="mt-2 text-xs text-muted-foreground">Updated {new Date(catalogue.fetchedAt).toLocaleString('en-GB')}</Text><Text className="mt-3 text-sm leading-6 text-muted-foreground">Offer hours and serving sizes are shown with each price. Check venue opening hours separately.</Text><Button className="mt-4" onPress={()=>router.push('/directory')}><Text>Venue directory</Text></Button><Button variant="outline" className="mt-3" onPress={()=>void Linking.openURL('https://www.pilsguiden.no/om-oss')}><Text>Pilsguiden</Text><ExternalLink size={14} color="#6A0DAD"/></Button><Button variant="outline" className="mt-3" disabled={refreshing} onPress={()=>void refresh()}><Text>{refreshing?'Refreshing…':'Refresh prices'}</Text></Button>{needsSyncNotice(message)&&<Text className="mt-2 text-xs text-muted-foreground">{message}</Text>}</View>
  {Platform.OS==='web'?<View className="mt-4 rounded-2xl border border-border bg-white p-5"><Text className="text-lg font-bold">Android app</Text><Button variant="outline" className="mt-4" onPress={()=>void Linking.openURL(SHARED_BASE_URL+'/apk?v='+encodeURIComponent(version))}><Download size={16} color="#6A0DAD"/><Text>Download APK</Text></Button></View>:<View className="mt-4 rounded-2xl border border-border bg-white p-5"><Text className="text-lg font-bold">App updates</Text><Button variant="outline" className="mt-4" disabled={updating} onPress={()=>void check()}><Download size={16} color="#6A0DAD"/><Text>{updating?'Checking…':'Check for update'}</Text></Button>{!!status&&<Text className="mt-3 text-sm">{status}</Text>}{downloaded&&<Button className="mt-3" onPress={()=>void Updates.reloadAsync()}><Text>Restart to update</Text></Button>}</View>}
  <Text className="mt-6 text-sm leading-6 text-muted-foreground">Prices compare 0.5 L; each offer shows the actual serving.</Text><Text className="mt-4 text-sm leading-6 text-muted-foreground">Your personal checklist stays on this device. Shared queue edits are saved online; edit invites allow changes, and view links are read-only. Location is used for distances. Place searches go to Photon; route coordinates go to FOSSGIS.</Text><Text className="mt-4 text-xs text-muted-foreground">Map & directory © OpenStreetMap contributors · ODbL</Text><Text className="mt-6 text-xs text-muted-foreground">Gaute · v{version}</Text>
 </ScrollView></SafeAreaView>;
}
