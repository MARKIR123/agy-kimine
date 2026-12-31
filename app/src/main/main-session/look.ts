import type { Settings } from '../../shared/types.js';
import type { ScreenContext } from '../screen-context.js';
import type { LookResult } from '../state-server.js';

export function createLook(deps: {
  screen: ScreenContext;
  getSettings(): Settings;
  askedByUser(): boolean;
  /** Asleep or getting ready for bed. She stops looking on her own, but still helps when asked. */
  resting?(): boolean;
  hidden?(): boolean;
  onLook(): void;
}): () => Promise<LookResult> {
  return async () => {
    const { screen } = deps;
    const allowed = () => {
      if(deps.hidden?.())return '基米奈已隐藏';
      const { screenWatch } = deps.getSettings();
      if (screenWatch === 'off') return '现在是不看屏幕模式';
      if (!deps.askedByUser() && screenWatch !== 'watch') return '需要用户先让我看屏幕';
      if (deps.resting?.() && !deps.askedByUser()) return '正在休息，先不看';
      return null;
    };
    const denied = allowed();
    if (denied) return { ok: false, reason: denied };
    const fg = await screen.foreground();
    const reason = allowed();
    if (reason) return { ok: false, reason };
    if (!fg) return { ok: false, reason: '没看清' };
    if (screen.isBlocked(fg, deps.getSettings())) return { ok: false, reason: '这个窗口不能看' };
    const asked = deps.askedByUser();
    if (!asked && screen.coolingDown()) return { ok: false, reason: '刚看过，等会儿再看' };
    const png = await screen.captureForLook(asked, deps.onLook);
    if (!png || allowed()) return { ok: false, reason: '没看清' };
    return { ok: true, png, app: fg.app, title: fg.title };
  };
}
