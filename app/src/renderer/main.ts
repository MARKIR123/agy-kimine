import {
  BRAIN_MODEL,
  STAGE_MARGIN_BOTTOM,
  STAGE_MARGIN_TOP,
  STAGE_MARGIN_X,
  STAGE_MINI_GAP,
} from '../shared/config.js';
import type {
  SessionsPayload,
  SessionView,
  Settings,
} from '../shared/types.js';
import { isDrag } from '../main/window-geometry.js';
import { type AtlasJson, SpritePlayer } from './sprites/atlas.js';
import bigAtlasRaw from './sprites/placeholder/big.json';
import bigPngUrl from './sprites/placeholder/big.png?url';
import miniAtlasRaw from './sprites/placeholder/mini.json';
import miniPngUrl from './sprites/placeholder/mini.png?url';
import { BigCatBrain } from './stage/bigcat.js';
import { layoutMinis } from './stage/layout.js';
import { MiniCatActor, type MiniCatFrame } from './stage/minicat.js';

const bigAtlas = bigAtlasRaw as AtlasJson;
const miniAtlas = miniAtlasRaw as AtlasJson;

interface MiniEntry {
  id: string;
  view: SessionView;
  actor: MiniCatActor;
  player: SpritePlayer;
  frame: MiniCatFrame;
  wasReporting: boolean;
  leaving: boolean;
}

interface DragState {
  pointerId: number;
  hit: 'big' | string;
  startScreenX: number;
  startScreenY: number;
  lastScreenX: number;
  lastScreenY: number;
  dragging: boolean;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load sprite image: ${src}`));
    img.src = src;
  });
}

function extractImageData(img: HTMLImageElement): ImageData | undefined {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (w <= 0 || h <= 0) return undefined;
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d');
  if (!ctx) return undefined;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, w, h);
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('stage') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('Missing #stage canvas element');
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context');
  }

  const [bigImg, miniImg] = await Promise.all([
    loadImage(bigPngUrl),
    loadImage(miniPngUrl),
  ]);
  const bigImageData = extractImageData(bigImg);
  const miniImageData = extractImageData(miniImg);

  const bigPlayer = new SpritePlayer(bigAtlas, bigImg, bigImageData);
  const bigCat = new BigCatBrain({ now: performance.now() });

  const minis: MiniEntry[] = [];
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let settings: Settings = {
    scale: 2,
    brainModel: BRAIN_MODEL,
    reducedMotion: reducedMotionQuery.matches,
  };
  let lastReducedMotion = settings.reducedMotion || reducedMotionQuery.matches;
  let lastStageW = 0;
  let lastStageH = 0;
  let interactive = false;
  let dragState: DragState | null = null;
  let lastLayoutXs: number[] = [];

  const isReducedMotion = (): boolean =>
    settings.reducedMotion || reducedMotionQuery.matches;

  const setInteractive = (on: boolean): void => {
    if (on === interactive) return;
    interactive = on;
    window.pet?.setInteractive(on);
    canvas.style.cursor = on ? 'pointer' : 'default';
  };

  const snapAllToFirstFrame = (): void => {
    bigPlayer.play(bigPlayer.current, { restart: true });
    for (const entry of minis) {
      entry.player.play(entry.player.current, { restart: true });
    }
  };

  const syncStageDimensions = (): void => {
    const layout = layoutMinis(
      minis.length,
      bigAtlas.nativeSize.w,
      miniAtlas.nativeSize.w,
      STAGE_MINI_GAP,
    );
    lastLayoutXs = layout.xs;

    const nativeW = layout.width + STAGE_MARGIN_X * 2;
    const nativeH =
      bigAtlas.nativeSize.h + STAGE_MARGIN_TOP + STAGE_MARGIN_BOTTOM;
    const pixelW = Math.max(1, Math.ceil(nativeW * settings.scale));
    const pixelH = Math.max(1, Math.ceil(nativeH * settings.scale));

    if (pixelW !== lastStageW || pixelH !== lastStageH) {
      lastStageW = pixelW;
      lastStageH = pixelH;
      canvas.width = pixelW;
      canvas.height = pixelH;
      canvas.style.width = `${pixelW}px`;
      canvas.style.height = `${pixelH}px`;
      window.pet?.setStageSize(pixelW, pixelH);
    }
  };

  const applySettings = (next: Settings): void => {
    settings = next;
    const rm = isReducedMotion();
    if (rm && !lastReducedMotion) {
      snapAllToFirstFrame();
    }
    lastReducedMotion = rm;
    syncStageDimensions();
  };

  reducedMotionQuery.addEventListener('change', () => {
    const rm = isReducedMotion();
    if (rm && !lastReducedMotion) {
      snapAllToFirstFrame();
    }
    lastReducedMotion = rm;
  });

  const applySessions = (payload: SessionsPayload): void => {
    const now = performance.now();
    const shownMap = new Map<string, SessionView>();
    for (const view of payload.shown) {
      shownMap.set(view.id, view);
    }

    // Mark departed minis as leaving
    for (const entry of minis) {
      if (!shownMap.has(entry.id) && !entry.leaving) {
        entry.leaving = true;
        entry.actor.leave(now);
      }
    }

    // Sync existing minis and add new ones
    for (const view of payload.shown) {
      const existing = minis.find((m) => m.id === view.id);
      if (existing) {
        const prevStatus = existing.view.status;
        existing.view = view;
        existing.leaving = false;
        existing.actor.sync(view, now);
        if (
          (view.status === 'waiting' || view.status === 'maybe-waiting') &&
          prevStatus !== 'waiting' &&
          prevStatus !== 'maybe-waiting'
        ) {
          bigCat.report('waiting', now);
        }
      } else {
        const actor = new MiniCatActor(view);
        const player = new SpritePlayer(miniAtlas, miniImg, miniImageData);
        const initialFrame = actor.update(now);
        minis.push({
          id: view.id,
          view,
          actor,
          player,
          frame: initialFrame,
          wasReporting: initialFrame.reporting,
          leaving: false,
        });
        if (view.status === 'waiting' || view.status === 'maybe-waiting') {
          bigCat.report('waiting', now);
        } else if (view.status === 'done') {
          bigCat.report('done', now);
        } else if (view.status === 'error') {
          bigCat.report('error', now);
        }
      }
    }

    syncStageDimensions();
  };

  const hitTest = (clientX: number, clientY: number): 'big' | string | null => {
    const scale = settings.scale;
    const nx = clientX / scale;
    const ny = clientY / scale;

    const bigX = STAGE_MARGIN_X;
    const bigY = STAGE_MARGIN_TOP;
    if (bigPlayer.alphaAt(nx - bigX, ny - bigY) > 0) {
      return 'big';
    }

    const groundY = STAGE_MARGIN_TOP + bigAtlas.baseline;
    const miniY = groundY - miniAtlas.baseline;
    for (let i = minis.length - 1; i >= 0; i--) {
      const entry = minis[i];
      const baseX = lastLayoutXs[i] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
      const miniX = STAGE_MARGIN_X + baseX + entry.frame.dx;
      if (entry.player.alphaAt(nx - miniX, ny - miniY) > 0) {
        return entry.id;
      }
    }

    return null;
  };

  canvas.addEventListener('pointermove', (e: PointerEvent) => {
    if (dragState && dragState.pointerId === e.pointerId) {
      const totalDx = e.screenX - dragState.startScreenX;
      const totalDy = e.screenY - dragState.startScreenY;
      if (!dragState.dragging && isDrag(totalDx, totalDy)) {
        dragState.dragging = true;
        bigCat.setDragged(true, performance.now());
      }
      if (dragState.dragging) {
        const stepDx = e.screenX - dragState.lastScreenX;
        const stepDy = e.screenY - dragState.lastScreenY;
        dragState.lastScreenX = e.screenX;
        dragState.lastScreenY = e.screenY;
        if (stepDx !== 0 || stepDy !== 0) {
          window.pet?.moveBy(stepDx, stepDy);
        }
      }
      return;
    }

    const hit = hitTest(e.clientX, e.clientY);
    setInteractive(hit !== null);
  });

  canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;

    setInteractive(true);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }

    dragState = {
      pointerId: e.pointerId,
      hit,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      lastScreenX: e.screenX,
      lastScreenY: e.screenY,
      dragging: false,
    };
  });

  const finishPointer = (e: PointerEvent, allowClick: boolean): void => {
    if (!dragState || dragState.pointerId !== e.pointerId) return;
    const state = dragState;
    dragState = null;

    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors
    }

    const now = performance.now();
    if (state.dragging) {
      bigCat.setDragged(false, now);
      window.pet?.dragEnd();
    } else if (allowClick && state.hit === 'big') {
      bigCat.pet(now);
    }

    const hit = hitTest(e.clientX, e.clientY);
    setInteractive(hit !== null);
  };

  canvas.addEventListener('pointerup', (e: PointerEvent) => {
    finishPointer(e, true);
  });

  canvas.addEventListener('pointercancel', (e: PointerEvent) => {
    finishPointer(e, false);
  });

  canvas.addEventListener('pointerleave', () => {
    if (!dragState) {
      setInteractive(false);
    }
  });

  canvas.addEventListener('contextmenu', (e: MouseEvent) => {
    e.preventDefault();
    const hit = hitTest(e.clientX, e.clientY);
    if (hit !== null) {
      window.pet?.openContextMenu();
    }
  });

  // Subscribe to IPC updates from main process
  if (window.pet) {
    window.pet.onSettings(applySettings);
    window.pet.onSessions(applySessions);

    const [initialSettings, initialSessions] = await Promise.all([
      window.pet.getSettings(),
      window.pet.getSessions(),
    ]);
    if (initialSettings) {
      applySettings(initialSettings);
    }
    if (initialSessions) {
      applySessions(initialSessions);
    }
  } else {
    syncStageDimensions();
  }

  const renderLoop = (now: number): void => {
    const reduced = isReducedMotion();

    // Advance mini cats and trigger big cat reports on rising edge of reporting
    let removedAny = false;
    for (let i = minis.length - 1; i >= 0; i--) {
      const entry = minis[i];
      const frame = entry.actor.update(now);
      entry.frame = frame;

      if (frame.reporting && !entry.wasReporting) {
        if (entry.view.status === 'done') {
          bigCat.report('done', now);
        } else if (entry.view.status === 'error') {
          bigCat.report('error', now);
        }
      }
      entry.wasReporting = frame.reporting;

      entry.player.play(frame.anim);
      if (!reduced) {
        entry.player.update(now);
      }

      if (entry.leaving && entry.actor.left) {
        minis.splice(i, 1);
        removedAny = true;
      }
    }

    if (removedAny) {
      syncStageDimensions();
    }

    // Advance big cat
    const bigAnim = bigCat.update(now);
    bigPlayer.play(bigAnim);
    if (!reduced) {
      bigPlayer.update(now);
    }

    // Draw stage
    const scale = settings.scale;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;

    const bigDrawX = Math.round(STAGE_MARGIN_X * scale);
    const bigDrawY = Math.round(STAGE_MARGIN_TOP * scale);
    bigPlayer.draw(ctx, bigDrawX, bigDrawY, scale);

    const groundY = STAGE_MARGIN_TOP + bigAtlas.baseline;
    const miniDrawY = Math.round((groundY - miniAtlas.baseline) * scale);
    for (let i = 0; i < minis.length; i++) {
      const entry = minis[i];
      const baseX = lastLayoutXs[i] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
      const miniDrawX = Math.round((STAGE_MARGIN_X + baseX + entry.frame.dx) * scale);
      entry.player.draw(ctx, miniDrawX, miniDrawY, scale);
    }

    requestAnimationFrame(renderLoop);
  };

  requestAnimationFrame(renderLoop);
}

boot().catch((err) => {
  console.error('[renderer] Failed to initialize pet stage:', err);
});
