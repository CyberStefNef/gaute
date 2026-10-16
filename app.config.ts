import type { ExpoConfig } from 'expo/config';
const config: ExpoConfig = {
  name:'Gaute',slug:'gaute',scheme:'gaute',version:'1.1.2',orientation:'portrait',
  icon:'./assets/icon.png',userInterfaceStyle:'light',backgroundColor:'#FFF5D6',primaryColor:'#6A0DAD',
  android:{adaptiveIcon:{foregroundImage:'./assets/android-icon-foreground.png',backgroundColor:'#FFD700',monochromeImage:'./assets/android-icon-monochrome.png'},package:'dev.stef.gautesbeercorner',versionCode:4,intentFilters:[{action:'VIEW',autoVerify:true,data:[{scheme:'https',host:'gaute.beer',pathPrefix:'/join'}],category:['BROWSABLE','DEFAULT']}],permissions:['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION'],blockedPermissions:['android.permission.RECORD_AUDIO','android.permission.SYSTEM_ALERT_WINDOW']},
  ios:{supportsTablet:true},web:{bundler:'metro',output:'single',favicon:'./assets/favicon.png'},
  runtimeVersion:'gaute-native-1',
  updates:{enabled:true,url:'https://gaute.beer/updates',checkAutomatically:'ON_LOAD',fallbackToCacheTimeout:0,codeSigningCertificate:'./certificates/update-certificate.pem',codeSigningMetadata:{keyid:'main',alg:'rsa-v1_5-sha256'}},
  plugins:['expo-router','expo-sqlite','@maplibre/maplibre-react-native',['expo-location',{locationWhenInUsePermission:'Show your distance to Oslo bars when you tap Near me.'}],['expo-splash-screen',{backgroundColor:'#FFD700',image:'./assets/splash-icon.png',imageWidth:140}], './scripts/with-release-signing.cjs','./scripts/with-gaute-cutover.cjs'],
  extra:{apiUrl:'https://gaute.beer'},
};
export default config;
