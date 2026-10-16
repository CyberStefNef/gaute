const {withAppBuildGradle}=require('expo/config-plugins');
module.exports=function(config){return withAppBuildGradle(config,c=>{
  const marker='signingConfigs {';
  const signing=`signingConfigs {
    personalRelease {
      storeFile file(System.getenv('PILS_KEYSTORE') ?: System.getProperty('user.home') + '/.local/share/pils-oslo/signing/release.keystore')
      storePassword System.getenv('PILS_STORE_PASSWORD')
      keyAlias 'pils-oslo'
      keyPassword System.getenv('PILS_STORE_PASSWORD')
    }`;
  if(!c.modResults.contents.includes('personalRelease {'))c.modResults.contents=c.modResults.contents.replace(marker,signing);
  c.modResults.contents=c.modResults.contents.replace(/release\s*\{\s*\/\/[\s\S]*?signingConfig signingConfigs.debug/,m=>m.replace('signingConfig signingConfigs.debug','signingConfig signingConfigs.personalRelease'));
  // Expo templates may omit the comment.
  c.modResults.contents=c.modResults.contents.replace(/(release\s*\{\s*)signingConfig signingConfigs.debug/,'$1signingConfig signingConfigs.personalRelease');
  return c;
});};
