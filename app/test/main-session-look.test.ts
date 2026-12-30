import { expect, it, vi } from 'vitest';
import { createLook } from '../src/main/main-session/look.js';
import { ScreenContext } from '../src/main/screen-context.js';
import type { Settings, ScreenWatch } from '../src/shared/types.js';

function setup(screenWatch: ScreenWatch, asked: boolean, title = '文档', resting = false) {
  let now = 0;
  const onLook = vi.fn();
  const capture = vi.fn(async (_max: number): Promise<Buffer | null> => Buffer.from('png'));
  const probe = vi.fn(async () => ({ app: 'Code', title, fullscreen: false }));
  const screen = new ScreenContext({ now: () => now, capture, probe });
  const look = createLook({ screen, onLook, askedByUser: () => asked, resting: () => resting,
    getSettings: () => ({ screenWatch, screenBlacklist: ['秘密'] } as Settings) });
  return { look, capture, probe, onLook, advance: () => { now += 180000; } };
}

it.each(['peek', 'summon', 'watch'] as const)('allows user requests in %s, announces before capture', async mode => {
  const { look, onLook, capture } = setup(mode, true);
  expect(await look()).toMatchObject({ ok: true, app: 'Code', title: '文档' });
  expect(capture).toHaveBeenCalledWith(1024);
  expect(onLook).toHaveBeenCalledBefore(capture);
  expect((await look()).ok).toBe(true);
});

it('blocks private and off windows without leaking details', async () => {
  const off = setup('off', true);
  expect(await off.look()).toEqual({ ok: false, reason: '现在是不看屏幕模式' });
  expect(off.probe).not.toHaveBeenCalled();
  const blocked = setup('watch', true, '秘密');
  expect(await blocked.look()).toEqual({ ok: false, reason: '这个窗口不能看' });
  expect(blocked.onLook).not.toHaveBeenCalled();
  expect(blocked.capture).not.toHaveBeenCalled();
  for (const mode of ['peek','summon'] as const) {
    const s = setup(mode, false);
    expect((await s.look()).ok).toBe(false);
    expect(s.capture).not.toHaveBeenCalled();
  }
});

it('limits automatic looks for three minutes and handles failures', async () => {
  const s = setup('watch', false);
  expect((await s.look()).ok).toBe(true);
  expect(await s.look()).toEqual({ ok: false, reason: '刚看过，等会儿再看' });
  s.advance();
  s.capture.mockRejectedValueOnce(Error('failed'));
  expect(await s.look()).toEqual({ ok: false, reason: '没看清' });
});

it('stops her own looks while she rests but still looks when the user asks', async () => {
  const own = setup('watch', false, '文档', true);
  expect(await own.look()).toEqual({ ok: false, reason: '正在休息，先不看' });
  expect(own.capture).not.toHaveBeenCalled();
  expect((await setup('watch', true, '文档', true).look()).ok).toBe(true);
});
