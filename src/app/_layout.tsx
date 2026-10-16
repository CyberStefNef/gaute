import '../../global.css';
import React from 'react';
import {Stack} from 'expo-router';
import {StatusBar} from 'expo-status-bar';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {StoreProvider} from '@/lib/store';
export default function Layout(){return <SafeAreaProvider><StoreProvider><StatusBar style="dark"/><Stack screenOptions={{headerShown:false,contentStyle:{backgroundColor:'#F8F7F2'}}}><Stack.Screen name="index"/><Stack.Screen name="venue/[id]" options={{presentation:'modal'}}/><Stack.Screen name="directory" options={{presentation:'modal'}}/><Stack.Screen name="about" options={{presentation:'modal'}}/></Stack></StoreProvider></SafeAreaProvider>;}
