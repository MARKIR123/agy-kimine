import type {MenuItemConstructorOptions} from 'electron';
import type {MenuState,MenuAction} from '../shared/types.js';
import {menuItems,savedChoices} from '../shared/menu.js';

export function trayTemplate(state:MenuState,run:(action:MenuAction)=>void){
  const items:MenuItemConstructorOptions[]=[];
  for(const item of menuItems(state)){
    if(item.id==='chatHistory' || item.id==='mainSession')items.push({type:'separator'});
    if(item.id==='mainSession'){
      const submenu:MenuItemConstructorOptions[]=savedChoices(state).map(c=>({
        label:c.label.replaceAll('&','&&'),type:'radio',checked:c.checked,click:()=>run(c.action),
      }));
      if(!state.mainCandidates?.length)submenu.unshift({label:'输入 /kimine 绑定',enabled:false});
      items.push({label:item.label,submenu});
    }else{
      if(item.id==='quit'){
        items.push({label:'快速静音',type:'checkbox',checked:state.soundMuted,
          click:()=>run(state.soundMuted?'setSoundMuted:false':'setSoundMuted:true')},{type:'separator'});
      }
      items.push({label:item.label,toolTip:item.hint,click:()=>run(item.action)});
    }
  }
  return items;
}
