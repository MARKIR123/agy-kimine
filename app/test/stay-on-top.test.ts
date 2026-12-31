import { DEFAULT_VOICE } from '../src/shared/voice.js';
import {describe,it,expect,vi} from 'vitest';
import {OrderGuard} from '../src/main/z-order.js';
import {ToggleBinding} from '../src/main/toggle-shortcut.js';
import {toggleLabel,shortcutOptions} from '../src/shared/toggle-shortcut.js';
import {parseMenuAction} from '../src/main/menu-actions.js';
import {trayTemplate} from '../src/main/tray-menu.js';
import {buildContextMenuModel} from '../src/renderer/ui/context-menu.js';
import {createLook} from '../src/main/main-session/look.js';
import type {ScreenContext} from '../src/main/screen-context.js';
import type {MenuState,Settings} from '../src/shared/types.js';

describe('foreground order',()=>{
  it('backs off after repeated repairs until the overlay leaves',async()=>{
    const inspect=vi.fn(async (repair:boolean):Promise<string>=>repair?'raised:85':'85');
    const guard=new OrderGuard(inspect);
    for(const at of [0,700,1400,5800,15000,42000])await guard.check(at);
    expect(inspect.mock.calls.flat()).toEqual([true,true,false,true,false,false]);
    inspect.mockResolvedValueOnce('clear');
    await guard.check(43000);
    await guard.check(43700);
    expect(inspect).toHaveBeenLastCalledWith(true);
  });
  it('coalesces wake and display notifications during a check',async()=>{
    const inspect=vi.fn(async()=> 'clear');
    const guard=new OrderGuard(inspect);
    await Promise.all([guard.check(10),guard.check(11),guard.check(12)]);
    expect(inspect).toHaveBeenCalledTimes(1);
  });
});

describe('hide shortcut',()=>{
  const state:MenuState={visible:true,scale:2,screenWatch:'off',soundVolume:0,soundMuted:true,
    chatter:'off',toggleShortcut:'Ctrl+Alt+N'};
  it('releases only its own binding, retries conflicts and accepts off',()=>{
    const api={register:vi.fn(()=>true),isRegistered:vi.fn(()=>false),unregister:vi.fn()};
    const binding=new ToggleBinding(api,vi.fn());
    expect(binding.bind('Ctrl+Alt+N')).toBe(true);
    api.register.mockReturnValueOnce(false);
    expect(binding.bind('Ctrl+Alt+H')).toBe(false);
    expect(api.unregister).toHaveBeenCalledWith('Ctrl+Alt+N');
    expect(binding.bind('Ctrl+Alt+H')).toBe(true);
    expect(binding.bind('off')).toBe(true);
    binding.dispose();
    expect(api.unregister.mock.calls).toEqual([['Ctrl+Alt+N'],['Ctrl+Alt+H']]);
    expect(api.register).toHaveBeenCalledTimes(3);
  });
  it('only offers supported keys and shows a conflict without advertising a dead binding',()=>{
    for(const option of shortcutOptions(state))expect(parseMenuAction(option.action)).toEqual({kind:'setShortcut',key:option.key});
    expect(parseMenuAction('setShortcut:Ctrl+C')).toBeNull();
    expect(toggleLabel(state)).toBe('隐藏基米奈  Ctrl+Alt+N');
    expect(toggleLabel({...state,toggleShortcut:'off'})).toBe('隐藏基米奈');
    const busy={...state,shortcutTaken:true};
    expect(buildContextMenuModel(busy).find(e=>e.id==='hide')).toMatchObject({label:'隐藏基米奈'});
    expect(shortcutOptions(busy)[0].label).toContain('被占用');
    expect(trayTemplate({...busy,visible:false},vi.fn())[1].label).toBe('显示基米奈');
    expect(trayTemplate({...state,visible:false},vi.fn())[1].label).toBe('显示基米奈  Ctrl+Alt+N');
  });
  it('rejects screen looks even on direct request while hidden or when hidden mid-request',async()=>{
    let hidden=true;
    const screen={foreground:vi.fn(async()=>{hidden=true;return {app:'test'}}),captureForLook:vi.fn()};
    const look=createLook({screen:screen as unknown as ScreenContext,getSettings:()=>({...state,...DEFAULT_VOICE,screenWatch:'watch',reducedMotion:false,screenBlacklist:[],meetingApps:[]} satisfies Settings),
      hidden:()=>hidden,askedByUser:()=>true,onLook:vi.fn()});
    expect((await look()).ok).toBe(false);
    expect(screen.foreground).not.toHaveBeenCalled();
    hidden=false;
    expect((await look()).ok).toBe(false);
    expect(screen.captureForLook).not.toHaveBeenCalled();
  });
});
