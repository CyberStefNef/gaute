import React,{useState} from 'react';
import {Platform,Share,View} from 'react-native';
import {Share2} from 'lucide-react-native';
import {Button} from './ui/button';
import {Text} from './ui/text';

export default function RouteShareButton({invite,name,label='Share route',disabled=false}:{invite:string;name:string;label?:string;disabled?:boolean}){
 const [showLink,setShowLink]=useState(false),[error,setError]=useState('');
 async function share(){
  setError('');
  try{
   if(Platform.OS==='web'){
    if(typeof navigator!=='undefined'&&navigator.share)await navigator.share({title:name,url:invite});
    else setShowLink(true);
   }else await Share.share({title:name,message:invite});
  }catch(e){if(e instanceof Error&&e.name==='AbortError')return;setShowLink(true);setError('Use the link below to share this route.');}
 }
 return <View className="gap-2"><Button variant="outline" size="sm" disabled={disabled||!invite} accessibilityLabel={label==='Share route'?label:'Share '+name} onPress={()=>void share()}><Share2 size={15} color="#17382E"/><Text>{label}</Text></Button>{showLink&&<View className="rounded-xl bg-background p-3"><Text selectable className="text-xs leading-5">{invite}</Text></View>}{!!error&&<Text className="text-xs text-muted-foreground">{error}</Text>}</View>;
}
