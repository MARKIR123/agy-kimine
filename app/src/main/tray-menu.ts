import {shortcutOptions,toggleLabel} from '../shared/toggle-shortcut.js';
import {chatterOptions} from '../shared/chatter.js';
import type {MenuItemConstructorOptions} from 'electron';
import type {MenuState,MenuAction,ScreenWatch} from '../shared/types.js';

export function trayTemplate(state:MenuState,handleMenuAction:(action:MenuAction|'toggleVisible')=>void){
    const scales: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];
    const screenWatchOptions: ReadonlyArray<{ mode: ScreenWatch; label: string }> = [
      { mode: 'peek', label: '偷瞄' },
      { mode: 'watch', label: '围观' },
      { mode: 'summon', label: '叫我才看' },
      { mode: 'off', label: '关闭' },
    ];
    const template: MenuItemConstructorOptions[] = [
      {
        label: '主会话',
        submenu: [
          ...(!state.mainCandidates?.length?[{label:'先在桌面端会话里说句话',enabled:false}]:[]),
          ...(state.mainCandidates ?? []).map(s => ({
            label: (s.title || s.id).replaceAll('&', '&&') + ' · ' + new Date(s.updatedAt).toLocaleString('zh-CN'),
            type: 'radio' as const, checked: s.id === state.mainId,
            click: () => handleMenuAction(`bindMain:${s.id}`),
          })),
          { label: '不绑定', type: 'radio', checked: !state.mainId, click: () => handleMenuAction('bindMain:') },
        ],
      },
      {
        label: toggleLabel(state,state.visible),
        click: () => handleMenuAction('toggleVisible'),
      },
      {
        label:state.shortcutTaken?'快捷键（被占用）':'快捷键',
        submenu:shortcutOptions(state).map(({label,checked,action})=>({
          label,checked,type:'radio' as const,click:()=>handleMenuAction(action),
        })),
      },
      { type: 'separator' },
      {
        label: '缩放倍数',
        submenu: scales.map((s) => ({
          label: `${s}×`,
          type: 'radio',
          checked: state.scale === s,
          click: () => {
            handleMenuAction(`setScale:${s}`);
          },
        })),
      },
      {
        label: '碎碎念',
        submenu: chatterOptions.map(({mode,label})=>({
          label,
          type:'radio',checked:state.chatter===mode,
          click:()=>handleMenuAction(`setChatter:${mode}`),
        })),
      },
      {
        label: '看屏幕',
        submenu: screenWatchOptions.map(({ mode, label }) => ({
          label,
          type: 'radio',
          checked: state.screenWatch === mode,
          click: () => {
            handleMenuAction(`setScreenWatch:${mode}`);
          },
        })),
      },
      {
        label: '现在别看',
        enabled: state.screenWatch !== 'off',
        click: () => handleMenuAction('setScreenWatch:off'),
      },
      {
        label: '静音',
        type: 'checkbox',
        checked: state.soundMuted,
        click: () => {
          handleMenuAction(state.soundMuted ? 'setSoundMuted:false' : 'setSoundMuted:true');
        },
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => handleMenuAction('quit'),
      },
    ];
    return template;
}
