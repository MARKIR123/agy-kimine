import { DEFAULT_VOICE } from '../src/shared/voice.js';
import { describe, expect, it, vi } from 'vitest';
import { createLook } from '../src/main/main-session/look.js';
import type { Settings } from '../src/shared/types.js';
import {
  DEFAULT_MEETING_APPS,
  DEFAULT_SCREEN_BLACKLIST,
  DEFAULT_SCREEN_WATCH,
  ScreenContext,
  type ForegroundInfo,
  type ScreenContextDeps,
} from '../src/main/screen-context.js';

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    scale: 2,
    chatter: 'low',
    reducedMotion: false,
    screenWatch: DEFAULT_SCREEN_WATCH,
    soundVolume: 0.5,
    soundMuted: false,
    ...DEFAULT_VOICE,
    screenBlacklist: [...DEFAULT_SCREEN_BLACKLIST],
    meetingApps: [...DEFAULT_MEETING_APPS],
    ...overrides,
  };
}

function makeDeps(overrides: Partial<ScreenContextDeps> = {}): ScreenContextDeps {
  return {
    probe: vi.fn(async (): Promise<ForegroundInfo | null> => ({
      app: 'Code',
      title: 'screen-context.ts - agy-mascot',
      fullscreen: false,
    })),
    idleSeconds: vi.fn(() => 10),
    capture: vi.fn(async () => Buffer.from('fake-png')),
    now: vi.fn(() => 1_000_000),
    ...overrides,
  };
}

describe('ScreenContext', () => {
  it('foreground probe failure yields null', async () => {
    const throwing = new ScreenContext(
      makeDeps({
        probe: vi.fn(async () => {
          throw new Error('powershell failed');
        }),
      }),
    );
    await expect(throwing.foreground()).resolves.toBeNull();

    const empty = new ScreenContext(
      makeDeps({
        probe: vi.fn(async () => null),
      }),
    );
    await expect(empty.foreground()).resolves.toBeNull();
  });

  it('blacklist matches app or title case-insensitively', () => {
    const ctx = new ScreenContext(makeDeps());
    const s = makeSettings();

    expect(ctx.isBlocked(null, s)).toBe(false);
    expect(
      ctx.isBlocked(
        { app: 'Code', title: 'notes.md - VS Code', fullscreen: false },
        s,
      ),
    ).toBe(false);

    // App match (case-insensitive)
    expect(
      ctx.isBlocked(
        { app: '1password', title: 'Vault', fullscreen: false },
        s,
      ),
    ).toBe(true);
    expect(
      ctx.isBlocked(
        { app: 'BITWARDEN', title: 'Desktop', fullscreen: false },
        s,
      ),
    ).toBe(true);

    // Title match (English case-insensitive + Chinese)
    expect(
      ctx.isBlocked(
        { app: 'msedge', title: 'Example - [inprivate]', fullscreen: false },
        s,
      ),
    ).toBe(true);
    expect(
      ctx.isBlocked(
        { app: 'chrome', title: '招商银行个人网银', fullscreen: false },
        s,
      ),
    ).toBe(true);
    expect(
      ctx.isBlocked(
        { app: 'chrome', title: 'New Incognito Tab', fullscreen: false },
        s,
      ),
    ).toBe(true);
    expect(
      ctx.isBlocked(
        { app: 'chrome', title: '无痕浏览模式', fullscreen: false },
        s,
      ),
    ).toBe(true);
  });

  it('meeting app triggers do-not-disturb', () => {
    const ctx = new ScreenContext(makeDeps({ idleSeconds: () => 30 }));
    const s = makeSettings();

    const zoomFg: ForegroundInfo = {
      app: 'zoom',
      title: 'Zoom Workplace',
      fullscreen: false,
    };
    const tencentFg: ForegroundInfo = {
      app: 'wemeetapp',
      title: '腾讯会议',
      fullscreen: false,
    };
    const feishuFg: ForegroundInfo = {
      app: 'Feishu',
      title: '飞书会议 - 每周同步',
      fullscreen: false,
    };
    const normalFg: ForegroundInfo = {
      app: 'Code',
      title: 'index.ts',
      fullscreen: false,
    };

    expect(ctx.isMeeting(zoomFg, s)).toBe(true);
    expect(ctx.isMeeting(tencentFg, s)).toBe(true);
    expect(ctx.isMeeting(feishuFg, s)).toBe(true);
    expect(ctx.isMeeting(normalFg, s)).toBe(false);

    expect(ctx.doNotDisturb(zoomFg, s, false)).toBe(true);
    expect(ctx.doNotDisturb(tencentFg, s, false)).toBe(true);
    expect(ctx.doNotDisturb(feishuFg, s, false)).toBe(true);
    expect(ctx.doNotDisturb(normalFg, s, false)).toBe(false);
  });

  it('typing alone is not do-not-disturb', () => {
    let idle = 0;
    const ctx = new ScreenContext(makeDeps({ idleSeconds: () => idle }));
    const s = makeSettings();
    const fg: ForegroundInfo = { app: 'Code', title: 'main.ts', fullscreen: false };

    expect(ctx.doNotDisturb(fg, s, false)).toBe(false);

    idle = 2;
    expect(ctx.doNotDisturb(fg, s, false)).toBe(false);

    idle = 2.9;
    expect(ctx.doNotDisturb(fg, s, false)).toBe(false);

    idle = 3;
    expect(ctx.doNotDisturb(fg, s, false)).toBe(false);

    // Interacting with the pet still triggers DND regardless of idle time
    expect(ctx.doNotDisturb(fg, s, true)).toBe(true);
  });

  it('userBusy reflects idle under 3s', () => {
    let idle = 0;
    const ctx = new ScreenContext(makeDeps({ idleSeconds: () => idle }));

    expect(ctx.userBusy()).toBe(true);

    idle = 2;
    expect(ctx.userBusy()).toBe(true);

    idle = 2.9;
    expect(ctx.userBusy()).toBe(true);

    idle = 3;
    expect(ctx.userBusy()).toBe(false);

    idle = 15;
    expect(ctx.userBusy()).toBe(false);
  });

  it('fullscreen and meeting still do-not-disturb', () => {
    const ctx = new ScreenContext(makeDeps({ idleSeconds: () => 20 }));
    const s = makeSettings();

    expect(
      ctx.doNotDisturb(
        { app: 'vlc', title: 'Movie', fullscreen: true },
        s,
        false,
      ),
    ).toBe(true);
    expect(
      ctx.doNotDisturb(
        { app: 'zoom', title: 'Zoom Workplace', fullscreen: false },
        s,
        false,
      ),
    ).toBe(true);
    expect(
      ctx.doNotDisturb(
        { app: 'Code', title: 'index.ts', fullscreen: false },
        s,
        false,
      ),
    ).toBe(false);
    expect(
      ctx.doNotDisturb(
        { app: 'Code', title: 'index.ts', fullscreen: false },
        s,
        true,
      ),
    ).toBe(true);
  });

  it('fullscreen triggers do-not-disturb', () => {
    const ctx = new ScreenContext(makeDeps({ idleSeconds: () => 20 }));
    const s = makeSettings();

    expect(
      ctx.doNotDisturb(
        { app: 'vlc', title: 'Movie', fullscreen: true },
        s,
        false,
      ),
    ).toBe(true);
    expect(
      ctx.doNotDisturb(
        { app: 'vlc', title: 'Movie', fullscreen: false },
        s,
        false,
      ),
    ).toBe(false);
  });

  it('watch captures at most once per 3 minutes', async () => {
    let clock = 10_000;
    const png1 = Buffer.from('png-1');
    const png2 = Buffer.from('png-2');
    const capture = vi
      .fn<ScreenContextDeps['capture']>()
      .mockResolvedValueOnce(png1)
      .mockResolvedValueOnce(png2);

    const ctx = new ScreenContext(
      makeDeps({
        capture,
        now: () => clock,
      }),
    );
    await expect(ctx.captureForLook(false, vi.fn())).resolves.toBe(png1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(1024);

    // Under 3 minutes (179_999 ms later): skipped
    clock += 179_999;
    await expect(ctx.captureForLook(false, vi.fn())).resolves.toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);

    // At 3 minutes (180_000 ms later): allowed again
    clock += 1;
    await expect(ctx.captureForLook(false, vi.fn())).resolves.toBe(png2);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('blocked window never captures', async () => {
    const capture = vi.fn(async () => Buffer.from('secret-png'));
    const ctx = new ScreenContext(
      makeDeps({
        probe: vi.fn(async () => ({
          app: 'chrome',
          title: 'My Bank Account - Sign In',
          fullscreen: false,
        })),
        capture,
      }),
    );

    for (const asked of [true, false]) {
      const look = createLook({screen:ctx, onLook:vi.fn(), askedByUser:()=>asked,
        getSettings:()=>makeSettings({screenWatch:'watch'})});
      expect(await look()).toEqual({ok:false,reason:'这个窗口不能看'});
    }
    expect(capture).not.toHaveBeenCalled();
  });
});

it('bypasses cooldown only for user requests', async () => {
  const screen = new ScreenContext(makeDeps());
  await screen.captureForLook(false, vi.fn());
  expect(screen.coolingDown()).toBe(true);
  expect(await screen.captureForLook(false, vi.fn())).toBeNull();
  expect(await screen.captureForLook(true, vi.fn())).toEqual(Buffer.from('fake-png'));
});
