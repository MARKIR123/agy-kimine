import type {MenuState} from './types.js';

export function menuItems(s:MenuState){
  const closed=s.screenWatch==='off';
  const key=s.toggleShortcut && s.toggleShortcut!=='off' && !s.shortcutTaken?s.toggleShortcut:'';
  return [
    {id:'hide',label:(s.visible?'躲一会儿':'出来玩')+(key?'  '+key:''),icon:'hide',action:'toggleVisible',hint:s.visible?'暂时藏起来，工作照常。点托盘图标就回来。':'让基米奈回到桌面。'},
    {id:'eyes',label:closed?'已闭眼':'快闭眼！',icon:closed?'eye':'open',action:'toggleEyes',hint:closed?'再点一次，恢复之前的看屏幕设置。':'立即停止看屏幕，再点一次恢复。'},
    {id:'chatHistory',label:'悄悄话本',icon:'chat',action:'chatHistory',hint:'翻看以前的对话。'},
    {id:'memoryPanel',label:'猫猫记事本',icon:'note',action:'memoryPanel',hint:'查看、修改或删除她记住的事。'},
    {id:'mainSession',label:'绑定会话',icon:'bind',hint:'切换收藏的会话。用 /kimine 绑定 来收藏。'},
    {id:'settings',label:'猫猫设置…',icon:'gear',action:'openSettings',hint:'调整个头、召唤、声音、隐私和会话。'},
    {id:'quit',label:'送她回窝',icon:'nest',action:'quit',hint:'退出桌宠，下次用 /kimine 叫她回来。'},
  ] as const;
}
export function savedChoices(state:MenuState){
  return [
    ...(state.mainCandidates??[]).map(s=>({id:'main-'+s.id,label:s.title||'未命名会话',
      checked:s.id===state.mainId,action:`bindMain:${s.id}` as const})),
    {id:'main-off',label:'不绑定',checked:!state.mainId,action:'bindMain:' as const},
  ];
}
