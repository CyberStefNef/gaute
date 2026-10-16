const {withAndroidManifest}=require('expo/config-plugins');

// Prebuild merges custom schemes across renames. Keep generated native files reproducible.
function removeRetiredLinks(manifest){
 for(const application of manifest.manifest.application||[]){
  for(const activity of application.activity||[]){
   activity['intent-filter']=(activity['intent-filter']||[]).filter(intent=>{
    if(!intent.data)return true;
    intent.data=intent.data.filter(data=>data.$?.['android:scheme']!=='gautesbeercorner'&&data.$?.['android:host']!=='gautesbeercorner.stef-mue02.chatgpt.site');
    return intent.data.length>0;
   });
  }
 }
 return manifest;
}
module.exports=config=>withAndroidManifest(config,config=>{removeRetiredLinks(config.modResults);return config;});
module.exports.removeRetiredLinks=removeRetiredLinks;
