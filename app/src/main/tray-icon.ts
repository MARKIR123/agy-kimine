import {nativeImage} from 'electron';
// Local character artwork. A public checkout builds without it.
const files=import.meta.glob<string>('./tray.png',{query:'?inline',import:'default',eager:true});

export function characterTrayIcon(){
  const source=files['./tray.png'];
  if(!source)return;
  const art=nativeImage.createFromDataURL(source);
  if(art.isEmpty())return;
  const icon=nativeImage.createEmpty();
  for(const scaleFactor of [1,1.25,1.5,2,3]){
    const size=Math.round(16*scaleFactor);
    icon.addRepresentation({scaleFactor,buffer:art.resize({width:size,height:size,quality:'best'}).toPNG()});
  }
  return icon;
}
