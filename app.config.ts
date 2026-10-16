import type { ExpoConfig } from 'expo/config';
const config: ExpoConfig = {
  name:'Gaute’s Beer Corner',slug:'gautesbeercorner',scheme:'gautesbeercorner',version:'1.1.1',orientation:'portrait',
  icon:'./assets/icon.png',userInterfaceStyle:'light',
  android:{package:'dev.stef.gautesbeercorner',versionCode:3,permissions:['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION'],blockedPermissions:['android.permission.RECORD_AUDIO','android.permission.SYSTEM_ALERT_WINDOW']},
  ios:{supportsTablet:true},web:{bundler:'metro',output:'single',favicon:'./assets/icon.png'},
  runtimeVersion:'gautesbeercorner-native-2',
  updates:{enabled:true,url:'https://stef-laptop.tail2c84a9.ts.net:8443/updates',checkAutomatically:'ON_LOAD',fallbackToCacheTimeout:0,codeSigningCertificate:'./certificates/update-certificate.pem',codeSigningMetadata:{keyid:'main',alg:'rsa-v1_5-sha256'}},
  plugins:['expo-router','expo-sqlite','@maplibre/maplibre-react-native',['expo-location',{locationWhenInUsePermission:'Show your distance to Oslo bars when you tap Near me.'}],['expo-splash-screen',{backgroundColor:'#17382E',image:'./assets/icon.png',imageWidth:140}], './scripts/with-release-signing.cjs'],
  extra:{apiUrl:'https://gautesbeercorner.stef-mue02.chatgpt.site'},
};
export default config;
