import { toggleLabel } from '../shared/toggle-shortcut.js';
import type { MainBubble } from '../shared/types.js';
import type { Anchor } from './actor/pickup.js';
import './ui/style.css';
import {
} from '../shared/config.js';
import type {
  ChatEntry,
  CursorPosition,
  DndState,
  MenuState,
  PetWorkArea,
  SessionsPayload,
  SessionView,
  Settings,
  WalkState,
} from '../shared/types.js';
import { DEFAULT_VOICE } from '../shared/voice.js';
import {
  computeActorAlignment,
  computeActorStagePad,
} from './actor/controller.js';
import { bindHandRecovery, handCursor } from './actor/hands.js';
import { getActorMoveSpec } from './actor/moves-ext.js';
import { canTidy, TIDY_RIGHT, TidyRoutine } from './stage/tidy.js';
import { TaskCheer } from './stage/task-cheer.js';
import { Actor3dRuntime } from './actor/runtime.js';
import { isDrag } from '../main/window-geometry.js';
import { Sfx } from './audio/sfx.js';
import {
  normalizeLandingStrength,
  shouldPlayWalkStep,
  purrLevel,
  shouldPurr,
  walkFrameFromStride,
  type WalkAnimSample,
} from './audio/triggers.js';
import {
  COMPILED_RAMPS, DAYLIGHT, type LightState,
} from './pixelfx/lighting.js';
import { PixelPipeline } from './pixelfx/pipeline.js';
import { drawShadow, shadowRect } from './pixelfx/shadow.js';
import { SpritePlayer, type PetZone } from './sprites/atlas.js';
import { resolveSpritePack } from './sprites/loader.js';
import { PuppetPlayer } from './sprites/puppet.js';
import {
  listAllAtlasAnims,
  selectBigPlayback,
  type PlaybackMode,
} from './sprites/variants.js';
import type { DevPreviewPanel } from './ui/dev-preview.js';
import { BigCatBrain, type ReportKind } from './stage/bigcat.js';
import {
  BodyPhysics,
  DRAG_RELEASE_MS,
  dragReleaseVelocity,
  type BodyDeform,
  type DragSample,
} from './stage/body-physics.js';
import {MenuReaction} from './stage/menu-reaction.js';
import { GazeController, hasGazeAnims, pickGazeDir } from './stage/gaze.js';
import { classifyPointerDown, RubSession } from './stage/input.js';
import { bigStagePad } from './stage/layout.js';
import {
  CONTEXT_MENU_GAP_NATIVE,
  computeStageDimensionsPure,
  type Size2D,
} from './stage/stage-layout.js';
import { PhoneSequence } from './stage/phone-sequence.js';
import type { PhoneTime } from './actor/phone.js';
import { Cadence, FPS } from './actor/cadence.js';
import { STRETCH_MS } from './actor/stretch.js';
import { BubbleSpeech } from './stage/bubble-speech.js';
import { MiniJealousy } from './stage/minicat.js';
import { SleepWiring, extent } from './stage/sleep-wiring.js';
import {BasketCarry,BASKET_IMPACT} from './stage/basket.js';
import {isDizzyLanding} from './stage/body-physics.js';
import { buildPerformCatalog, executePerform } from './stage/perform.js';
import { PET } from './stage/petting.js';
import { RoamController } from './stage/roam.js';
import { WALK_SPEED } from '../shared/walk.js';
import type { RubSide } from './stage/rub-anims.js';
import { PixelContextMenu } from './ui/context-menu.js';
import { ChatHistoryPanel } from './ui/history.js';
import { HoverBar, OverflowBadge } from './ui/hoverbar.js';
import { InputBubble } from './ui/input.js';
import { MemoryPanel } from './ui/memory-panel.js';
import {
  placeFloatingRect,
  type AnchorRect,
  type PlacedRect,
  type StageBounds,
} from './ui/layout.js';
import { QUIT_HOST_LINES, QuitPleaBubble } from './ui/quit-plea.js';
import { plainText } from './ui/plain-text.js';
import { SpeechBubble } from './ui/speech.js';
import { SessionTray } from './ui/tray.js';

const spritePack = resolveSpritePack();
const bigAtlas = spritePack.big.atlas;
const bigPngUrl = spritePack.big.imageUrl;
const baseStagePad = bigStagePad(bigAtlas);
const actorAlignment = computeActorAlignment(bigAtlas.nativeSize, bigAtlas.baseline);
let stagePad = baseStagePad;

// Native-pixel space reserved below Big Cat's feet so the hoverbar never shifts the stage.
const HOVER_BAR_SPACE = 18;
const OVERFLOW_BADGE_SPACE = 32;
const HOVER_LEAVE_DELAY_MS = 280;
const PET_ZONE_LABELS: Record<PetZone, string> = {
  head_l: '头',
  head_m: '头',
  head_r: '头',
  ear: '耳朵',
  face: '脸',
  chin: '下巴',
  belly: '肚子',
  tail: '尾巴',
  body: '身子',
};
const REPORT_EVENTS: Record<ReportKind, string> = {
  done: '基米完成了任务',
  error: '基米遇到了错误',
  waiting: '基米在等用户',
};

interface DragState {
  anchor?: Anchor | null;
  basketOffset?: number;
  basket?: BasketCarry;
  pointerId: number;
  button: number;
  hit: 'big' | string;
  pivot: { x: number; y: number };
  startScreenX: number;
  startScreenY: number;
  lastScreenX: number;
  lastScreenY: number;
  dragging: boolean;
  samples: DragSample[];
}

interface BodyRun {
  physics: BodyPhysics;
  movesWindow: boolean;
  saveHome: boolean;
  lastAt: number;
  x: number;
  y: number;
  frameX: number;
  frameY: number;
  lastShear: number;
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
  // Keep the small sprite stage CPU-backed. Otherwise Chromium can block
  // the next 2D canvas flush behind the WebGL driver's first draw, even
  // while all JavaScript waits for shaders and GPU fences asynchronously.
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context');
  }
  const uiRoot = document.getElementById('ui-root') as HTMLDivElement | null;
  if (!uiRoot) {
    throw new Error('Missing #ui-root container element');
  }

  const bigImg = await loadImage(bigPngUrl);
  const bigImageData = extractImageData(bigImg);

  const bigPlayer = new SpritePlayer(bigAtlas, bigImg, bigImageData);
  const bigPuppetPlayer = bigAtlas.puppet
    ? new PuppetPlayer(bigAtlas, bigImg, bigImageData)
    : null;
  let activeBigMode: PlaybackMode = 'sprite';
  const savedTemper=await window.pet?.loadTemper?.().catch(()=>null);
  const bootNow = performance.now();
  const bigCat = new BigCatBrain({
    now: bootNow, atlas: bigAtlas,
    // The stretch is offered before the model loads; the yawn also has atlas frames.
    getAnimDurationMs: anim => anim==='idle_act_stretch' ? STRETCH_MS :
      actor3d.isReady && ['idle_act_yawn','idle_act_sit','cheer','cheer@big'].includes(anim)
        ? getActorMoveSpec(anim)?.durationMs ?? null : null,
    bubbleOpen: () => speechBubble.isVisible || inputBubble.isOpen,
  });
  const gaze = hasGazeAnims(bigAtlas) ? new GazeController(bigAtlas) : null;
  let gazeCursor: CursorPosition | null = null;
  const voice = new BubbleSpeech();
  const phone = new PhoneSequence();
  const taskCheer = new TaskCheer();
  let phoneTime: PhoneTime | undefined;
  const rest=new SleepWiring(bigCat,window.pet??{},savedTemper,bootNow,Date.now());
  const tidy=new TidyRoutine(window.pet??{});
  let tidyBed:ReturnType<TidyRoutine['visual']>;
  const mood = rest.mood;
  bigCat.setMood(mood.mood, bootNow);

  const rememberEvent = (event:string) => window.pet?.recordInteraction(event);
  const noteUserInteraction = (now: number): void => {
    tidy.interrupt(now);
    rest.touch(now);
    if(!rest.quiet)speechBubble.hide();
  };

  const reportBigCat = (kind: ReportKind, now: number, big=false): void => {
    roam.interruptRetreat();
    if(rest.quiet)rest.sleep.notice(now);
    else bigCat.report(kind, now, big && actor3d.isReady);
    mood.apply({ kind: 'agent_event' }, now);
    bigCat.setMood(mood.mood, now);
    rememberEvent(REPORT_EVENTS[kind]);
  };

  const ZERO_DEFORM: BodyDeform = { squashRows: 0, shearPerRow: 0, pivotRow: 0 };
  let walkState: WalkState | null = null;
  let workArea: PetWorkArea | null = null;
  // Track displacement of the logical window, including its fall after release.
  let nestPin: { x:number; y:number; startX:number; startY:number } | undefined;
  let bodyRun: BodyRun | null = null;
  let pendingDrop: DragState | null = null;
  let bodyDeform: BodyDeform = { ...ZERO_DEFORM };
  // The window moves with her in the air, so the ground shadow is only drawn while grounded.
  let bodyAirborne = false;
  let dndActive = false;
  let userBusy = false;

  const roam = new RoamController({
    getGeometry: () => {
      if (walkState) {
        return {
          homeX: walkState.homeX,
          currentX: walkState.x,
          workArea: walkState.workArea,
          winWidth: walkState.winWidth,
          scale: settings.scale,
        };
      }
      return {
        homeX: 0,
        currentX: 0,
        workArea: { x: 0, y: 0, width: 0, height: 0 },
        winWidth: lastStageW,
        scale: settings.scale,
      };
    },
    walkTo: (targetX, speedPxPerSec) =>
      window.pet?.walkTo
        ? window.pet.walkTo(targetX, speedPxPerSec)
        : Promise.resolve('cancelled'),
    cancelWalk: () => {
      window.pet?.cancelWalk?.();
    },
    setHome: () => {
      // Main process persists and updates home on dragEnd()
    },
    setWalking: (dir) => {
      bigCat.setWalking(dir, performance.now());
    },
    onRoamStarted: (now) => {
      bigCat.roamStarted(now);
    },
    onRoamEnded: (now, completed) => {
      bigCat.roamEnded(now);
      if (completed) {
        mood.apply({ kind: 'roamed' }, now);
        bigCat.setMood(mood.mood, now);
      }
    },
    onLinger: (now) => {
      bigCat.triggerIdleAction(['idle_act_look_back', 'idle_act_look_up'], now);
    },
  });

  const setBigCatDragged = (
    on: boolean,
    now: number,
    pivot?: { x: number; y: number },
  ): void => {
    bigCat.setDragged(on, now, true);
    noteUserInteraction(now);
    if (on) {
      bodyRun = null;
      pendingDrop = null;
      bodyDeform = { ...ZERO_DEFORM };
      window.pet?.startCarry?.();
      roam.onDragStarted();
      changeVoice();
      rest.lift(now);
      nestPin=rest.sleep.inNest && workArea && dragState?.anchor ? {
        x:workArea.x,y:workArea.y,startX:dragState.startScreenX,startY:dragState.startScreenY,
      } : undefined;
      if (dragState?.anchor) {
        actor3d.beginGrab(dragState.anchor,now,{
          x:dragState.startScreenX/settings.scale, y:dragState.startScreenY/settings.scale,
        });
        updateGrabStage();
      }
      mood.apply({ kind: 'delta', delta: { boredom: -10 } }, now);
      bigCat.setMood(mood.mood, now);
      if (pivot) {
        const area: PetWorkArea = workArea ?? {
          displayId: 0,
          x: 0,
          y: 0,
          width: lastStageW,
          footOffsetY: footOffsetY(),
          workArea: {
            x: 0,
            y: 0,
            width: Math.max(1, lastStageW),
            height: Math.max(1, lastStageH),
          },
          taskbarSide: 'bottom',
        };
        const run = startBody(area, now, false);
        run.physics.grab(pivot, now);
      }
    } else {
      rememberEvent('用户把基米奈拖到了新位置');
    }
  };

  const resetBodyDeform = (now: number, cancelDrag = false): void => {
    if(cancelDrag && (rest.sleep.held || rest.sleep.carrying))rest.land(now,false,Date.now());
    if (cancelDrag && dragState) {
      const state = dragState;
      dragState = null;
      releaseCaptureSafe(state.pointerId);
      if (state.dragging) {
        if (!state.basket) setBigCatDragged(false, now);
        interruptHands();
        actor3d.endGrab();
        updateGrabStage();
        window.pet?.dragEnd();
        roam.onDragDropped();
      }
    }
    if (actor3d.grabbing && cancelDrag) {
      interruptHands();
      actor3d.endGrab();
      updateGrabStage();
    }
    pendingDrop = null;
    bodyDeform = { ...ZERO_DEFORM };
    pendingChainImpulseX = 0;
    pendingChainImpulseY = 0;
    bigPipeline.reset();
    if (bodyRun) {
      bodyRun.physics.reset();
      if (!bodyRun.movesWindow || bodyRun.physics.settled) {
        bodyRun = null;
        bodyAirborne = false;
      }
    }
  };

  let devPreviewPanel: DevPreviewPanel | null = null;
  let devPreviewAnim: string | null = null;
  let contextMenuAnchorContentY = 0;
  let contextMenuSide: 'right' | 'left' = 'right';
  let contextMenuOpenSeq = 0;
  let historyOpenSeq = 0;

  let shownIds = new Set<string>();
  let miniBusy = false;
  let miniLook: {cursor: CursorPosition; until: number}|undefined;
  const jealousy = new MiniJealousy();
  let allSessions: SessionView[] = [];
  let mainId: string | undefined;
  let userInputSeq = 0;
  let mainStatus: SessionView['status'] | undefined;
  let overflowCount = 0;

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let userHidden=false;
  const unread:MainBubble[]=[];
  let settings: Settings = {
    scale: 2,
    chatter: 'low',
    reducedMotion: reducedMotionQuery.matches,
    screenWatch: 'peek',
    soundVolume: 0.5,
    soundMuted: false,
    ...DEFAULT_VOICE,
    screenBlacklist: [],
    meetingApps: [],
  };
  const sfx = new Sfx({ volume: settings.soundVolume, muted: settings.soundMuted });
  // Keep the full string in layout. Pending syllables brighten at the same
  // offsets as the audio, without a second typewriter timer.
  const speakBubble = (text: string, thought = false) => {
    const notes = sfx.say(text,thought);
    if (!notes?.length || isReducedMotion()) return;
    const line = speechBubble.element.firstElementChild;
    const full = line?.textContent;
    if (!line || !full || !full.endsWith(text)) return;
    const chars = Array.from(text.trim());
    line.replaceChildren(full.slice(0,full.length-text.length) + chars.slice(0,notes[0].index).join(''));
    notes.forEach(({index,at},i) => {
      const part = document.createElement('span');
      part.textContent = chars.slice(index,notes[i+1]?.index).join('');
      line.append(part);
      part.animate([{opacity:.45},{opacity:1}],{duration:32,delay:at*1000,fill:'backwards'});
    });
  };
  const changeVoice = (text?: string) => {
    voice.change(text);
    if (text) sfx.say(text);
    else sfx.stopSpeech();
  };
  const syncMute = () => sfx.setMuted(settings.soundMuted || userHidden || document.hidden || rest.suspended);
  syncMute();
  const unlockSfx = (): void => {
    sfx.unlock();
    window.removeEventListener('pointerdown', unlockSfx, true);
    window.removeEventListener('keydown', unlockSfx, true);
  };
  window.addEventListener('pointerdown', unlockSfx, true);
  window.addEventListener('keydown', unlockSfx, true);
  window.addEventListener('beforeunload', () => sfx.dispose());

  // Sleeping strokes are handled by SleepWiring, never enter the awake petting
  // state machine or send a second interaction that could wake her up.
  let gentleSince: number | undefined;
  let previousStroke = {x:0, y:0, at:0};
  const brush = (e: PointerEvent, now: number) => {
    const distance = Math.hypot(e.screenX - previousStroke.x, e.screenY - previousStroke.y);
    const ms = Math.max(8,now - previousStroke.at);
    previousStroke = {x:e.screenX,y:e.screenY,at:now};
    if (distance > 0) sfx.rub(distance / ms, rest.sleep.sleeping);
  };
  const syncPurr = (now: number): void => {
    const pet = bigCat.petting;
    if (!rest.pressing) gentleSince = undefined;
    if (gentleSince !== undefined) {
      const elapsed = now - gentleSince - 220;
      const t = Math.max(0,Math.min(1,elapsed / 1450));
      sfx.purr(elapsed >= 0,t*t*(3-2*t),rest.sleep.sleeping);
    } else {
      sfx.purr(shouldPurr(pet),purrLevel(pet),rest.sleep.sleeping);
    }
  };
  let lastReducedMotion = settings.reducedMotion || reducedMotionQuery.matches;
  let stageRatio = 1;
  let lastStageW = 0;
  let lastStageH = 0;
  let lastStageScale = settings.scale;
  let lastStagePadX = stagePad.x;
  let lastStagePadTop = stagePad.top;
  let stageOffsetY = 0;
  let leftExtraNative = 0;
  let rightExtraNative = 0;
  let topExtraNative = 0;
  let leftInsetPx = 0;
  let rightInsetPx = 0;
  let topInsetPx = 0;
  const footOffsetY = (): number =>
    stageOffsetY + (stagePad.top + bigAtlas.baseline + 1) * settings.scale;
  let interactive = false;
  let dragState: DragState | null = null;
  let rubPress: { pointerId: number; screenX: number; screenY: number; x: number; y: number } | null = null;
  const rubTarget = {
    rubStart: (now: number, zone: PetZone, side?: RubSide): void => {
      resetBodyDeform(now, true);
      roam.catchUp(now);
      rest.petStart();
      bigCat.rubStart(now, zone, side, rubPoint);
      syncPurr(now);
      noteUserInteraction(now);
      rememberEvent(`用户摸了基米奈的${PET_ZONE_LABELS[zone]}`);
    },
    rubStroke: (now: number, zone: PetZone, side?: RubSide): void => {
      // The atlas detector only selects a legacy A/B pose. Every physical
      // pointer movement, including a slow stroke, is sampled below.
      bigCat.rubStroke(now, zone, side, rubPoint);
    },
    rubEnd: (now: number): void => {
      rubPoint = undefined;
      handCursor(canvas,false);
      bigCat.rubEnd(now);
      rest.petEnd(Date.now());
      syncPurr(now);
      noteUserInteraction(now);
    },
  };
  const rubSession = new RubSession(rubTarget, bigAtlas.petZones);

  // UI state
  let hoverOverBigFeet = false;
  let hoverOverBar = false;
  let hoverBarHideTimer: number | null = null;

  const isReducedMotion = (): boolean =>
    settings.reducedMotion || reducedMotionQuery.matches;

  const puppetPad = bigAtlas.puppet?.rig.pad;
  const bigPadL = bigAtlas.puppet ? Math.max(0, Math.trunc(puppetPad?.l ?? 0)) : baseStagePad.x;
  const bigPadT = bigAtlas.puppet ? Math.max(0, Math.trunc(puppetPad?.t ?? 0)) : baseStagePad.top;
  const bigPadR = bigAtlas.puppet ? Math.max(0, Math.trunc(puppetPad?.r ?? 0)) : baseStagePad.x;
  const bigPadB = bigAtlas.puppet ? Math.max(0, Math.trunc(puppetPad?.b ?? 0)) : baseStagePad.bottom;
  const bigLightPad = { x: bigPadL, top: bigPadT };
  const bigPipeline = new PixelPipeline({
    ramps: COMPILED_RAMPS,
    reducedMotion: isReducedMotion,
    atlas: bigAtlas,
    baseline: bigAtlas.baseline,
    padTop: bigPadT,
  });
  bigPuppetPlayer?.setPipeline(bigPipeline);
  let pendingChainImpulseX = 0;
  let pendingChainImpulseY = 0;
  let lastPipelineAt = bootNow;

  const syncCssGlobals = (): void => {
    document.documentElement.style.setProperty('--s', String(settings.scale));
    document.documentElement.dataset.reducedMotion = String(isReducedMotion());
  };

  const setInteractive = (on: boolean): void => {
    if (on === interactive) return;
    interactive = on;
    window.pet?.setInteractive(on);
    canvas.style.cursor = on ? 'pointer' : 'default';
  };

  const snapAllToFirstFrame = (): void => {
    pendingChainImpulseX = 0;
    pendingChainImpulseY = 0;
    bigPipeline.reset();
    bigPlayer.play(bigPlayer.current, { restart: true });
    if (bigPuppetPlayer && bigPuppetPlayer.current) {
      bigPuppetPlayer.play(bigPuppetPlayer.current, { restart: true });
    }
  };

  // --- UI Components ---
  let layoutRafPending = false;
  const scheduleLayoutSync = (): void => {
    if (layoutRafPending) return;
    layoutRafPending = true;
    requestAnimationFrame(() => {
      layoutRafPending = false;
      syncStageDimensions();
      positionUiElements();
    });
  };

  const closeAllStatusCards = () => window.pet?.miniCard?.(null);
  const inputBubble = new InputBubble({
    onVoice: changeVoice,
    onMain: async (id, text) => {
      const now = performance.now();
      noteUserInteraction(now);
      if(dndActive)await window.pet?.sendMain(id,text);
      else await rest.sendMain(id,text,now,isReducedMotion());
    },
    onRetry: id => window.pet?.retryMain(id),
    onGoMain: id => window.pet?.goLook(id),
    onChoose: () => chooseMain(true),
    onOpenChange: (open) => {
      const now = performance.now();
      if (open) {
        quitPlea.cancel();
        speechBubble.hide();
        if (contextMenu.isVisible) {
          contextMenuOpenSeq++;
          contextMenu.close({ immediate: true });
        }
        memoryPanel.close();
        if (sessionTray.isOpen) {
          sessionTray.close();
        }
        if (devPreviewPanel?.isOpen) {
          devPreviewPanel.close();
        }
        closeAllStatusCards();
        window.pet?.setFocusable(true);
      } else {
        noteUserInteraction(now);
        if (
          !contextMenu.isOpen &&
          !memoryPanel.isOpen &&
          !quitPlea.isPleading
        ) {
          window.pet?.setFocusable(false);
        }
      }
      bigCat.setListening(open, now);
      refreshHoverBarState();
      scheduleLayoutSync();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });
  inputBubble.element.addEventListener('input', () => bigCat.cancelPerformances());

  const speechBubble = new SpeechBubble({
    onVoice: text => {
      voice.change(text);
      if (text) speakBubble(text);
      else sfx.stopSpeech();
    },
    onClick: () => {
      inputBubble.open();
    },
    onIgnored: () => {},
    onLayoutChange: scheduleLayoutSync,
  });
  const sessionTray = new SessionTray({
    onSelectSession: (session) => {
      sessionTray.close();
      window.pet?.markRead(session.id);
      if (mainId && session.parentId === mainId && shownIds.has(session.id)) window.pet?.miniCard?.(session.id);
      else window.pet?.goLook(session.id);
    },
    onClose: () => {
      refreshHoverBarState();
      scheduleLayoutSync();
    },
    onLayoutChange: () => {
      if (sessionTray.isOpen) speechBubble.hide();
      scheduleLayoutSync();
    },
  });

  const historyPanel = new ChatHistoryPanel({
    onSwitch: legacy => openChatHistory(legacy),
    onClear: () => {
      void window.pet?.clearChatHistory?.();
    },
    onOpenChange: (open) => {
      if (open) {
        quitPlea.cancel();
        if (contextMenu.isVisible) {
          contextMenuOpenSeq++;
          contextMenu.close({ immediate: true });
        }
        memoryPanel.close();
        if (sessionTray.isOpen) {
          sessionTray.close();
        }
        if (devPreviewPanel?.isOpen) {
          devPreviewPanel.close();
        }
        closeAllStatusCards();
      } else {
        historyOpenSeq++;
      }
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });

  const openChatHistory = (legacy=false): void => {
    const seq = ++historyOpenSeq;
    if (window.pet?.getChatHistory) {
      void window.pet
        .getChatHistory(legacy)
        .then((entries) => {
          if (seq !== historyOpenSeq) return;
          historyPanel.open(entries,legacy);
        })
        .catch(() => {
          if (seq !== historyOpenSeq) return;
          historyPanel.open([],legacy);
        });
    } else {
      historyPanel.open([],legacy);
    }
  };

  const memoryPanel = new MemoryPanel({
    listMemories: () => window.pet?.listMemories?.() ?? Promise.resolve([]),
    onUpdate: (id, text) =>
      window.pet?.updateMemory?.(id, text) ??
      Promise.resolve({ rejected: 'not_found' as const }),
    onForget: (id) => window.pet?.forgetMemory?.(id) ?? Promise.resolve(false),
    onClearAll: () => window.pet?.clearMemories?.() ?? Promise.resolve(),
    onOpenChange: (open) => {
      if (open) {
        quitPlea.cancel();
        speechBubble.hide();
        if (contextMenu.isVisible) {
          contextMenuOpenSeq++;
          contextMenu.close({ immediate: true });
        }
        historyOpenSeq++;
        historyPanel.close();
        sessionTray.close();
        devPreviewPanel?.close();
        closeAllStatusCards();
        window.pet?.setFocusable(true);
      } else if (
        !inputBubble.isOpen &&
        !contextMenu.isOpen &&
        !quitPlea.isPleading
      ) {
        window.pet?.setFocusable(false);
      }
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });

  const getRightSidePanel = () => {
    if (memoryPanel.isOpen) {
      return { element: memoryPanel.element, width: 196, height: 156 };
    }
    if (historyPanel.isOpen) {
      return { element: historyPanel.element, width: 168, height: 168 };
    }
    return null;
  };

  const hoverBar = new HoverBar({
    onChatClick: () => {
      if (inputBubble.isOpen) {
        inputBubble.close();
      } else {
        inputBubble.open();
      }
    },
    onTrayClick: () => {
      if (sessionTray.isOpen) {
        sessionTray.close();
      } else {
        quitPlea.cancel();
        if (contextMenu.isVisible) {
          contextMenuOpenSeq++;
          contextMenu.close({ immediate: true });
        }
        if (inputBubble.isOpen) {
          inputBubble.close();
        }
        if (devPreviewPanel?.isOpen) {
          devPreviewPanel.close();
        }
        closeAllStatusCards();
        sessionTray.open();
      }
      refreshHoverBarState();
    },
    onHideClick: () => window.pet?.hide?.(),
    onHoverChange: (hovered) => {
      hoverOverBar = hovered;
      updateHoverBarVisibility();
    },
  });

  const overflowBadge = new OverflowBadge(() => {
    quitPlea.cancel();
    if (contextMenu.isVisible) {
      contextMenuOpenSeq++;
      contextMenu.close({ immediate: true });
    }
    if (inputBubble.isOpen) {
      inputBubble.close();
    }
    if (devPreviewPanel?.isOpen) {
      devPreviewPanel.close();
    }
    if (!sessionTray.isOpen) {
      closeAllStatusCards();
    }
    sessionTray.toggle();
    refreshHoverBarState();
  });

  const reaction=new MenuReaction(text=>window.pet?.optionResponse?.(text));
  window.pet?.onOption?.((action,name)=>{
    reaction.event(action,name,performance.now());
    if(action==='open'||action==='close')bigCat.setMenuOpen(contextMenu.isOpen||reaction.settings,performance.now());
  });
  const contextMenu = new PixelContextMenu({
    react:(action,name)=>reaction.event(action,name,performance.now()),
    onAction: (action) => {
      if (action === 'devPreview') {
        devPreviewPanel?.toggle();
        return;
      }
      if (action === 'debugRoam') {
        const now = performance.now();
        bigCat.forceRoamSoon(now);
        return;
      }
      if (action === 'chatHistory') {
        if (historyPanel.isOpen) {
          historyPanel.close();
        } else {
          openChatHistory();
        }
        return;
      }
      if (action === 'memoryPanel') {
        if (memoryPanel.isOpen) {
          memoryPanel.close();
        } else {
          void memoryPanel.open();
        }
        return;
      }
      if (action === 'quit') {
        quitPlea.requestQuit();
        return;
      }
      if (action === 'hide' || action==='toggleVisible') {
        quitPlea.cancel();
      }
      window.pet?.menuAction(action);
    },
    onOpenChange: (open) => {
      const now = performance.now();
      bigCat.setMenuOpen(open || reaction.settings, now);
      if(!open)reaction.event('leave','',now);
      if (open) {
        resetBodyDeform(now, true);
        speechBubble.hide();
        if (inputBubble.isOpen) {
          inputBubble.close();
        }
        if (sessionTray.isOpen) {
          sessionTray.close();
        }
        if (historyPanel.isOpen) {
          historyOpenSeq++;
          historyPanel.close();
        }
        memoryPanel.close();
        if (devPreviewPanel?.isOpen) {
          devPreviewPanel.close();
        }
        closeAllStatusCards();
        hoverBar.setVisible(false);
        hoverOverBigFeet = false;
        hoverOverBar = false;
        window.pet?.setFocusable(true);
      } else if (
        !inputBubble.isOpen &&
        !memoryPanel.isOpen &&
        !quitPlea.isPleading
      ) {
        window.pet?.setFocusable(false);
      }
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  }, { devPreview: import.meta.env.DEV });
  window.pet?.onPanel?.(panel=>{
    if(panel==='chatHistory')openChatHistory();
    if(panel==='memoryPanel')void memoryPanel.open();
  });
  contextMenu.element.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  const quitPlea = new QuitPleaBubble({
    onQuit: () => {
      window.pet?.quitConfirmed();
    },
    onStay: () => window.pet?.stayed?.(),
    onFade: () => document.body.classList.add('px-leaving'),
    onPleaChange: (pleading) => {
      const now = performance.now();
      if (pleading) {
        rest.touch(now);
        rest.sleep.interrupt(now);
        resetBodyDeform(now, true);
        speechBubble.hide();
        if (contextMenu.isVisible) {
          contextMenuOpenSeq++;
          contextMenu.close({ immediate: true });
        }
        if (inputBubble.isOpen) {
          inputBubble.close();
        }
        if (sessionTray.isOpen) {
          sessionTray.close();
        }
        if (historyPanel.isOpen) {
          historyOpenSeq++;
          historyPanel.close();
        }
        memoryPanel.close();
        if (devPreviewPanel?.isOpen) {
          devPreviewPanel.close();
        }
        closeAllStatusCards();
        hoverBar.setVisible(false);
        hoverOverBigFeet = false;
        hoverOverBar = false;
        // Only a quit from her own menu may take the keyboard.
        if (!quitPlea.isLeaving) window.pet?.setFocusable(true);
      } else if (
        !inputBubble.isOpen &&
        !contextMenu.isOpen &&
        !memoryPanel.isOpen
      ) {
        window.pet?.setFocusable(false);
      }
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => {
      changeVoice(quitPlea.isVisible ? quitPlea.textEl.textContent ?? '' : '');
      scheduleLayoutSync();
    },
    bigCat,
    atlas: bigAtlas,
    mood,
    isReducedMotion,
    canHandleEscape: () => !contextMenu.isOpen,
  });

  uiRoot.append(
    hoverBar.element,
    overflowBadge.element,
    sessionTray.element,
    inputBubble.element,
    speechBubble.element,
    quitPlea.element,
    historyPanel.element,
    memoryPanel.element,
    contextMenu.element,
  );

  // Dev-only animation preview panel (Ctrl+Alt+P); tree-shaken in production builds
  if (import.meta.env.DEV) {
    const { DevPreviewPanel: DevPreviewPanelCtor } = await import('./ui/dev-preview.js');
    devPreviewPanel = new DevPreviewPanelCtor(
      listAllAtlasAnims(bigAtlas),
      {
        onSelectAnim: (anim) => {
          devPreviewAnim = anim;
          if (anim) {
            const sel = selectBigPlayback(bigAtlas, anim);
            if (sel.mode === 'puppet' && bigPuppetPlayer) {
              bigPuppetPlayer.play(sel.anim, { restart: true, forceLoop: true });
            } else {
              bigPlayer.play(sel.anim, { restart: true });
            }
          }
        },
        onToggle: (open) => {
          if (open) {
            quitPlea.cancel();
            speechBubble.hide();
            if (contextMenu.isVisible) {
              contextMenuOpenSeq++;
              contextMenu.close({ immediate: true });
            }
            if (inputBubble.isOpen) inputBubble.close();
            if (sessionTray.isOpen) sessionTray.close();
            closeAllStatusCards();
          }
        },
        onLayoutChange: () => scheduleLayoutSync(),
      },
      bigImageData ? { atlas: bigAtlas, atlasData: bigImageData } : undefined,
    );
    uiRoot.appendChild(devPreviewPanel.element);

    bigPlayer.onEnd((finishedAnim) => {
      if (devPreviewAnim !== null && selectBigPlayback(bigAtlas, devPreviewAnim).anim === finishedAnim) {
        bigPlayer.play(finishedAnim, { restart: true });
      }
    });

    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        devPreviewPanel?.toggle();
      }
    });
    window.pet?.onDevPreviewToggle?.(() => {
      devPreviewPanel?.toggle();
    });
  }

  const refreshHoverBarState = (): void => {
    const hasUnread = unread.length>0 || allSessions.some(s =>
      mainId && (s.id === mainId || s.parentId === mainId) &&
      (s.unread || s.status === 'waiting' || s.status === 'maybe-waiting' || s.status === 'error'));
    hoverBar.setActiveState({
      chatOpen: inputBubble.isOpen,
      trayOpen: sessionTray.isOpen,
      hasUnread,
    });
  };

  const updateHoverBarVisibility = (): void => {
    const shouldShow = hoverOverBigFeet || hoverOverBar;
    if (shouldShow) {
      if (hoverBarHideTimer !== null) {
        window.clearTimeout(hoverBarHideTimer);
        hoverBarHideTimer = null;
      }
      if (!hoverBar.visible) {
        hoverBar.setVisible(true);
        positionUiElements();
      }
    } else if (hoverBar.visible && hoverBarHideTimer === null) {
      hoverBarHideTimer = window.setTimeout(() => {
        hoverBarHideTimer = null;
        if (!hoverOverBigFeet && !hoverOverBar) {
          hoverBar.setVisible(false);
        }
      }, HOVER_LEAVE_DELAY_MS);
    }
  };

  const normalStagePad = computeActorStagePad(baseStagePad, bigAtlas.nativeSize, bigAtlas.baseline, true);

  const measureElementBox = (el: HTMLElement): Size2D => ({
    width: el.offsetWidth,
    height: el.offsetHeight,
  });

  const buildStageLayoutInput = () => {
    const scale = settings.scale;
    const normalPad = normalStagePad;
    const rightPanel = getRightSidePanel();
    const menuSizes = contextMenu.isVisible ? contextMenu.measureSizes(scale) : null;
    const catScreenCenterX = workArea
      ? workArea.x + (normalPad.x + bigAtlas.nativeSize.w / 2) * scale
      : null;
    return {
      scale,
      bigSize: bigAtlas.nativeSize,
      baseline: bigAtlas.baseline,
      normalPad,
      stagePad,
      hoverBarSpace: HOVER_BAR_SPACE,
      overflowCount,
      overflowBadgeSpace: OVERFLOW_BADGE_SPACE,
      margin,
      grabStage,
      quitPlea: quitPlea.isVisible ? measureElementBox(quitPlea.element) : null,
      inputBubble: !quitPlea.isVisible && inputBubble.isOpen ? measureElementBox(inputBubble.element) : null,
      speechBubble:
        !quitPlea.isVisible && !inputBubble.isOpen && speechBubble.isVisible
          ? measureElementBox(speechBubble.element)
          : null,
      sessionTray: sessionTray.isOpen ? measureElementBox(sessionTray.element) : null,
      devPreview: devPreviewPanel?.isOpen ? measureElementBox(devPreviewPanel.element) : null,
      contextMenu: menuSizes,
      rightPanel: rightPanel ? measureElementBox(rightPanel.element) : null,
      workArea: workArea?.workArea ?? null,
      stageScreenY: workArea?.y ?? null,
      catScreenCenterX,
    };
  };

  const bigBaseW = bigAtlas.puppet
    ? Math.max(bigAtlas.nativeSize.w, bigAtlas.puppet.rig.canvas.w)
    : bigAtlas.nativeSize.w;
  const bigBaseH = bigAtlas.puppet
    ? Math.max(bigAtlas.nativeSize.h, bigAtlas.puppet.rig.canvas.h)
    : bigAtlas.nativeSize.h;
  const nativeBodyCanvas = document.createElement('canvas');
  nativeBodyCanvas.width = bigBaseW + bigPadL + bigPadR;
  nativeBodyCanvas.height = bigBaseH + bigPadT + bigPadB;
  const nativeBodyCtx = nativeBodyCanvas.getContext('2d', { willReadFrequently: true });

  const actor3d = new Actor3dRuntime();
  actor3d.ensureLoaded();
  let entering = true;
  window.addEventListener('beforeunload', () => {
    rest.dispose(performance.now(),Date.now());
    actor3d.dispose();
  });
  let rubPoint: { x:number; y:number } | undefined;
  const interruptHands = bindHandRecovery(canvas,actor3d.hands,
    () => dragState?.pointerId ?? rubSession.activePointerId ?? rubPress?.pointerId,
    () => { rubPoint = undefined; actor3d.fx?.clear(); });
  // Reserve the expanded locks and brush tip at maximum swing.
  let margin = { x:0, right:0, y:0 };
  let grabStage = false;
  function grabPoint() {
    const scale=settings.scale;
    if (dragState?.basket) return;
    if (dragState) return { x:dragState.lastScreenX/scale, y:dragState.lastScreenY/scale };
    if (nestPin && workArea && rest.sleep.inNest) return {
      x:(nestPin.startX+workArea.x-nestPin.x)/scale,
      y:(nestPin.startY+workArea.y-nestPin.y)/scale,
    };
  }
  function updateGrabStage() {
    const normal=normalStagePad;
    const grab=(actor3d.grabbing || actor3d.hands.visible);
    const inNest=actor3d.canNest && (rest.sleep.inNest || actor3d.drawingNest);
    const entering=inNest && rest.sleep.phase==='nesting' && !rest.sleep.compact && !isReducedMotion();
    const left=normal.x+actorAlignment.offsetX+64;
    const right=normal.x+bigAtlas.nativeSize.w-actorAlignment.offsetX-64;
    // Reserve the moving basket once, never a permanent screen-wide surface.
    const available=workArea ? (workArea.workArea.x+workArea.workArea.width-workArea.x)/settings.scale-left : extent.edge;
    const basket=entering?Math.min(extent.edge,Math.ceil(available)):112;
    // Leave enough room for the old bed during a long drag. Grow in blocks
    // so that a one-pixel mouse move doesn't reallocate the canvas.
    // Match the point used by NestLayer. A resize acknowledgement can still
    // contain the old window origin after the pointer has moved a long way.
    const point=grab && inNest && nestPin ? grabPoint() : undefined;
    const dx=point && nestPin ? point.x-nestPin.startX/settings.scale : 0;
    const dy=point && nestPin ? point.y-nestPin.startY/settings.scale : 0;
    const reserve=(distance:number,base:number)=>Math.max(base,Math.ceil(distance/64)*64);
    const x=grab?reserve(dx,144):tidy.visible?Math.max(0,144-left):inNest?Math.max(0,(entering?extent.left:112)-left):0;
    const extra=grab?reserve(-dx,144):inNest?Math.max(0,basket-right):tidy.visible?Math.max(0,TIDY_RIGHT-right):0;
    const y=grab?reserve(Math.abs(dy),128):inNest?40:0;
    if(margin.x===x && margin.right===extra && margin.y===y)return;
    margin={x,y,right:extra};
    grabStage=!!(x||extra||y);
    stagePad={ x:normal.x+x,top:normal.top+y,bottom:normal.bottom+y };
    syncStageDimensions();
    positionUiElements();
  }
  let lastBigAnimName = 'idle';
  let lastRenderNow = bootNow;
  let lastWalkDeltaNative = 0;
  let pendingActor3dRestart = false;
  let bigRenderedWithActor3d = false;
  let missingAssetNotified = false;

  const drawBigCat = (x: number, y: number, scale: number, light: LightState, beginPaint:(sameActor:boolean)=>boolean): void => {
    if (actor3d.isReady) {
      // The dialog owns the 3D pose even when the atlas skips animations
      // for reduced motion. The 2D fallback keeps its original selection.
      const farewell=quitPlea.isFarewell;
      const pleading=quitPlea.isPleading || farewell;
      const reducedMotion=isReducedMotion();
      let anim=farewell?'farewell':pleading?'cry':lastBigAnimName;
      let response:ReturnType<MenuReaction['sample']>;
      let cursor=miniLook?.cursor??gazeCursor;
      if(contextMenu.isOpen || reaction.active){
        const available=!rest.quiet && !userHidden && !document.hidden && !phoneTime && !phone.active &&
          !pleading && !dragState && !actor3d.grabbing && !bodyRun && !tidy.active && !devPreviewAnim &&
          bigCat.petting.phase==='idle' && !roam.restSide && !roam.isRoaming;
        if(available && (contextMenu.isOpen || reaction.settings) && gazeCursor){
          cursor=gazeCursor;
          anim='gaze_'+pickGazeDir(cursor.x-bigAtlas.nativeSize.w/2,cursor.y-bigAtlas.nativeSize.h*.4);
        }
        response=reaction.sample(lastRenderNow,available,reducedMotion);
      }
      const params = {
        ctx,
        x,
        y,
        scale,
        alignment: actorAlignment,
        beginPaint,
        tidyBed,
        carryBasket: !!dragState?.basket && dragState.dragging,
        sleep:!pleading && devPreviewAnim===null?rest.visual(actor3d.canNest):undefined,
        interacting: isUserInteracting() || !!dragState || speechBubble.isVisible,
        pet: !pleading && devPreviewAnim===null && bigCat.petting.phase!=='idle' ? bigCat.petting : undefined,
        restSide: !pleading && devPreviewAnim===null ? roam.restSide : 0,
        grabPoint: grabPoint(),
        bodyDeform,
        now: lastRenderNow,
        phoneTime,
        anim,
        menuFace:response?.face,
        previewSpeech:response?.speech,
        reducedMotion,
        cursor,
        light,
        bigNativeSize: bigAtlas.nativeSize,
        bigLightPad,
        walkDeltaNative: lastWalkDeltaNative,
        // Sample actual window motion in native dots, including the throw after release.
        windowPosition: dragState?.dragging || bodyRun?.movesWindow
          ? [window.screenX / scale, window.screenY / scale]
          : undefined,
        bodyShear: bodyDeform.shearPerRow,
        restart: pendingActor3dRestart,
      } satisfies Parameters<Actor3dRuntime['draw']>[0];
      voice.draw(actor3d.speech, params.now, !!dragState?.dragging || actor3d.grabbing || !rest.canSpeak);
      // A cold rig only activates on an unoccupied idle or sleep frame.
      // If interrupted during warm-up, prime idle rather than painting the atlas.
      const drawn3d = actor3d.draw(params) || (actor3d.isReady && actor3d.draw({
        ...params, anim: 'idle', interacting: false, pet: undefined, restSide: 0,
        grabPoint: undefined, rubPoint: undefined,
      }));
      pendingActor3dRestart = false;
      handCursor(canvas,drawn3d && (params.carryBasket || actor3d.hands.hidesPointer));
      if (drawn3d) {
        bigRenderedWithActor3d = true;
        if (canvas.dataset.bigMode !== 'actor3d') canvas.dataset.bigMode = 'actor3d';
        return;
      }
    } else {
      pendingActor3dRestart = false;
    }
    if (actor3d.state !== 'failed') return;
    if (
      !missingAssetNotified &&
      actor3d.isMissingAsset &&
      actor3d.errorMessage &&
      !document.hidden &&
      !speechBubble.isVisible &&
      !inputBubble.isOpen &&
      !quitPlea.isVisible
    ) {
      missingAssetNotified = true;
      speechBubble.showMain('notice', actor3d.errorMessage);
    }
    beginPaint(false);
    bigRenderedWithActor3d = false;
    if (canvas.dataset.bigMode !== activeBigMode) canvas.dataset.bigMode = activeBigMode;

    bigPipeline.setBodyDeform(bodyDeform);
    bigPipeline.setLight(light);

    if (activeBigMode === 'puppet' && bigPuppetPlayer) {
      bigPuppetPlayer.draw(ctx, x, y, scale);
      return;
    }

    if (bigPipeline.isIdentity() || !nativeBodyCtx) {
      bigPlayer.draw(ctx, x, y, scale);
      return;
    }

    const width = nativeBodyCanvas.width;
    const height = nativeBodyCanvas.height;
    nativeBodyCtx.clearRect(0, 0, width, height);
    nativeBodyCtx.imageSmoothingEnabled = false;
    bigPlayer.draw(nativeBodyCtx, bigPadL, bigPadT, 1);

    const imgData = nativeBodyCtx.getImageData(0, 0, width, height);
    bigPipeline.process('', imgData.data, width, height, imgData.data);
    nativeBodyCtx.putImageData(imgData, 0, 0);

    ctx.drawImage(
      nativeBodyCanvas,
      0, 0, width, height,
      x - bigPadL * scale,
      y - bigPadT * scale,
      width * scale,
      height * scale,
    );
  };

  let paintedStage: string | undefined;
  // A GPU reset wipes the canvas; unchanged frames must be painted again.
  canvas.addEventListener('contextrestored',()=>{paintedStage=undefined});
  const drawStage = (heightAboveGround = 0) => {
    if (document.hidden || (!actor3d.isReady && actor3d.state !== 'failed')) return;
    const scale = settings.scale;

    const bigDrawX = Math.round(stagePad.x * scale);
    const bigDrawY = Math.round(stageOffsetY + stagePad.top * scale);
    const groundY = stagePad.top + bigAtlas.baseline;
    const effectiveShadowHeight =
      heightAboveGround >= 0 && bigRenderedWithActor3d
        ? heightAboveGround + actor3d.shadowHeightDots
        : heightAboveGround;
    const shadow=!(actor3d.canNest && rest.sleep.inNest) && !actor3d.grabbing && effectiveShadowHeight >= 0
      ? effectiveShadowHeight : -1;
    const clip=rest.sleep.inNest && workArea && !rest.sleep.held ? workArea : null;
    const clipX=clip && clip.workArea.x-clip.x+leftInsetPx;
    const ground=Math.round(stageOffsetY + groundY * scale);
    const stageKey=[bigDrawX,bigDrawY,scale,ground,shadow,clipX,clip?.workArea.width].join(',');
    let painted=false;
    drawBigCat(bigDrawX, bigDrawY, scale, DAYLIGHT, sameActor=>{
      if(sameActor && paintedStage===stageKey)return false;
      painted=true;
      paintedStage=stageKey;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.imageSmoothingEnabled=false;
      if(shadow>=0)drawShadow(ctx,bigDrawX+bigAtlas.nativeSize.w*scale/2,ground,scale,
        shadowRect(bigAtlas.nativeSize.w,shadow));
      // A partly visible basket must not spill into the neighbouring display.
      if(clip && clipX!==null){
        ctx.save();
        ctx.beginPath();
        ctx.rect(clipX,0,clip.workArea.width,lastStageH);
        ctx.clip();
      }
      return true;
    });
    if(painted && clip)ctx.restore();
    if (entering && (bigRenderedWithActor3d || actor3d.state === 'failed')) {
      entering = false;
      if (!isReducedMotion()) canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
    }
    return painted;
  };

  const syncStageDimensions = (): void => {
    const scale = settings.scale;
    const normalPad = normalStagePad;
    const layout = computeStageDimensionsPure(buildStageLayoutInput());

    contextMenuSide = layout.contextMenuSide;
    leftExtraNative = layout.leftExtraNative;
    rightExtraNative = layout.rightExtraNative;
    topExtraNative = layout.topExtraNative;
    leftInsetPx = layout.grabInset?.x ?? 0;
    rightInsetPx = layout.grabInset?.right ?? 0;
    topInsetPx = layout.grabInset?.y ?? 0;

    stagePad = {
      x: normalPad.x + leftExtraNative,
      top: normalPad.top + margin.y,
      bottom: normalPad.bottom + margin.y,
    };

    const nextOffsetY = layout.stageOffsetY;
    const geometryChanged =
      nextOffsetY !== stageOffsetY ||
      scale !== lastStageScale ||
      stagePad.x !== lastStagePadX ||
      stagePad.top !== lastStagePadTop;
    stageOffsetY = nextOffsetY;
    lastStageScale = scale;
    lastStagePadX = stagePad.x;
    lastStagePadTop = stagePad.top;

    const pixelW = layout.pixelW;
    const pixelH = layout.pixelH;

    const ratio = window.devicePixelRatio || 1;
    const sizeChanged = pixelW !== lastStageW || pixelH !== lastStageH || ratio !== stageRatio;
    if (sizeChanged) {
      lastStageW = pixelW;
      lastStageH = pixelH;
      stageRatio = ratio;
      paintedStage=undefined;
      canvas.width = Math.round(pixelW * ratio);
      canvas.height = Math.round(pixelH * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      canvas.style.width = `${pixelW}px`;
      canvas.style.height = `${pixelH}px`;
      uiRoot.style.width = `${pixelW}px`;
      uiRoot.style.height = `${pixelH}px`;
      drawStage();
    }
    if (sizeChanged || geometryChanged) {
      window.pet?.setStageSize(pixelW, pixelH, {
        scale,
        grabInset: layout.grabInset,
        pad: { x: stagePad.x, top: stagePad.top + stageOffsetY / scale },
        centerOffsetX: layout.centerOffsetX,
        footOffsetY: layout.footOffsetY,
      });
    }
  };

  const startBody = (state: PetWorkArea, now: number, movesWindow: boolean, saveHome = false): BodyRun => {
    const y = movesWindow
      ? state.y
      : Math.max(state.workArea.y, state.workArea.y + state.workArea.height - state.footOffsetY);
    const physics = new BodyPhysics({ ...state, y, dnd: () => dndActive });
    bodyRun = {
      physics,
      movesWindow,
      saveHome,
      lastAt: now,
      x: state.x,
      y: state.y,
      frameX: state.x,
      frameY: y,
      lastShear: 0,
    };
    return bodyRun;
  };

  function moveBasket(state: DragState) {
    if (!workArea || !state.basket) return;
    const {x,y}=state.basket.position(workArea,state.lastScreenX,state.lastScreenY,window.screen,settings.scale);
    if(x===workArea.x && y===workArea.y)return;
    window.pet?.moveBy(x-workArea.x,y-workArea.y);
    workArea={...workArea,x,y};
  }

  const applyWorkArea = (state: PetWorkArea): void => {
    const expectedWidth = lastStageW - leftInsetPx - rightInsetPx;
    const expectedFoot = footOffsetY() - topInsetPx;
    if (Math.abs(state.width - expectedWidth) > 1 || Math.abs(state.footOffsetY - expectedFoot) > 1) return;
    workArea = state;
    if (dragState?.dragging && dragState.basket) moveBasket(dragState);
    if (dragState?.dragging || pendingDrop || walkState?.walking) return;
    if (bodyRun?.movesWindow) {
      bodyRun.physics.setStageGeometry(state.width, state.footOffsetY);
      bodyRun.physics.setWorkArea(state.workArea, state.taskbarSide);
      bodyRun.x = state.x;
      bodyRun.y = state.y;
      bodyRun.frameX = state.x;
      bodyRun.frameY = state.y;
    } else if (state.y + state.footOffsetY < state.workArea.y + state.workArea.height) {
      startBody(state, performance.now(), true);
    }
    positionHoverBar();
  };

  const advanceBody = (now: number): void => {
    const run = bodyRun;
    if (!run) return;
    const frame = run.physics.step(now - run.lastAt);
    run.lastAt = now;
    bodyDeform = frame.deform;
    bodyAirborne = frame.airborne;
    if (run.movesWindow) {
      const moveDx = frame.x - run.frameX;
      const moveDy = frame.y - run.frameY;
      run.frameX = frame.x;
      run.frameY = frame.y;
      if (moveDx !== 0 || moveDy !== 0) {
        pendingChainImpulseX += moveDx / settings.scale;
        pendingChainImpulseY += moveDy / settings.scale;
      }
      if (frame.landedSpeed !== undefined && frame.landedSpeed > 0) {
        pendingChainImpulseY += Math.min(10, frame.landedSpeed / (120 * settings.scale));
        sfx.thud(normalizeLandingStrength(frame.landedSpeed));
      }
      // A drop right on the floor can settle without a landing velocity.
      const carrying=rest.sleep.carrying;
      const dropped = (actor3d.released || rest.sleep.held || carrying) && !frame.airborne;
      if(dropped){
        const hard=isDizzyLanding(frame.landedSpeed,carrying?BASKET_IMPACT:undefined);
        rest.land(now,hard && !(carrying && dndActive),Date.now());
      }
      if(!carrying)bigCat.setBodyMotion(frame.airborne,frame.landedSpeed !== undefined || dropped,now,
        frame.landedSpeed,dropped ? { shaken:actor3d.shaken,tail:actor3d.grabbedTail } : undefined);
      if (dropped) {
        actor3d.endGrab();
        updateGrabStage();
      }
      const x = Math.round(frame.x);
      const y = Math.round(frame.y);
      if (x !== run.x || y !== run.y) {
        window.pet?.moveWindowTo(x, y);
        run.x = x;
        run.y = y;
        if (workArea) workArea = { ...workArea, x, y };
        if (walkState) walkState = { ...walkState, x, y };
        positionHoverBar();
      }
    } else {
      const shearDelta = frame.deform.shearPerRow - run.lastShear;
      if (shearDelta !== 0 && pendingChainImpulseX === 0) {
        // Pendulum swing while held still trails hair/tail half a beat behind.
        pendingChainImpulseX += shearDelta * 50;
      }
    }
    run.lastShear = frame.deform.shearPerRow;
    if (!dragState?.dragging && run.physics.settled) {
      bodyRun = null;
      bodyDeform = { ...ZERO_DEFORM };
      bodyAirborne = false;
      if (run.saveHome) {
        window.pet?.dragEnd();
        roam.onDragDropped();
      }
    }
  };

  const clampLeft = (desiredLeft: number, width: number, margin: number): number => {
    const maxLeft = Math.max(margin, lastStageW - width - margin);
    return Math.round(Math.min(maxLeft, Math.max(margin, desiredLeft)));
  };

  const positionHoverBar = (): void => {
    if (!hoverBar.visible) return;
    const scale = settings.scale;
    const barW = hoverBar.element.offsetWidth || 56 * scale;
    const barH = hoverBar.element.offsetHeight || 14 * scale;
    const centerX = (stagePad.x + bigAtlas.nativeSize.w / 2) * scale;
    const footY = footOffsetY();
    const availableBottom = workArea
      ? workArea.workArea.y + workArea.workArea.height - (workArea.y - topInsetPx)
      : lastStageH;
    const belowFeet = footY + scale;
    const y = belowFeet + barH <= availableBottom ? belowFeet : footY - barH - scale;
    hoverBar.element.style.left = `${clampLeft(centerX - barW / 2, barW, 3 * scale)}px`;
    hoverBar.element.style.top = `${Math.round(y)}px`;
  };

  const applyPlacedRect = (el: HTMLElement, rect: PlacedRect): void => {
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.dataset.placement = rect.placement;
  };

  const positionUiElements = (): void => {
    const scale = settings.scale;
    const margin = 3 * scale;
    const gap = 5 * scale;
    const bounds: StageBounds = {
      width: lastStageW,
      height: lastStageH,
      margin,
    };
    const bounds3d = actor3d.grabBounds;
    const sleeping = actor3d.sleepOffset;
    const bigX = (stagePad.x + (bounds3d ? actorAlignment.offsetX + bounds3d.x : sleeping?.x??0))*scale;
    const bigY = stageOffsetY + (stagePad.top + (bounds3d ? actorAlignment.offsetY + bounds3d.y : sleeping?.y??0))*scale;
    const bigW = (bounds3d?.w ?? bigAtlas.nativeSize.w)*scale;
    const bigH = (bounds3d?.h ?? bigAtlas.nativeSize.h)*scale;
    const bigCenterX = bigX + bigW / 2;
    const bigAnchor: AnchorRect = {
      x: bigX,
      y: bigY,
      width: bigW,
      height: bigH,
    };

    positionHoverBar();

    if (overflowCount > 0) {
      const badgeX = bigAnchor.x + bigAnchor.width + 3 * scale;
      const badgeY = bigAnchor.y + bigAnchor.height * .6;
      overflowBadge.element.style.left = `${Math.round(badgeX)}px`;
      overflowBadge.element.style.top = `${Math.round(badgeY)}px`;
    }

    const visibleBounds = (edgeMargin: number): { minX: number; minY: number; width: number; height: number; margin: number } => {
      if (!workArea) {
        return { minX: 0, minY: 0, width: lastStageW, height: lastStageH, margin: edgeMargin };
      }
      const winX = workArea.x - leftInsetPx;
      const winY = workArea.y - topInsetPx;
      const wa = workArea.workArea;
      const minX = Math.max(0, wa.x - winX);
      const minY = Math.max(0, wa.y - winY);
      const maxX = Math.min(lastStageW, wa.x + wa.width - winX);
      const maxY = Math.min(lastStageH, wa.y + wa.height - winY);
      return {
        minX,
        minY,
        width: maxX > minX ? maxX : lastStageW,
        height: maxY > minY ? maxY : lastStageH,
        margin: edgeMargin,
      };
    };

    const placeInVisible = (anchor: AnchorRect, size: { width: number; height: number }): PlacedRect => {
      const vb = visibleBounds(margin);
      const localAnchor: AnchorRect = {
        x: anchor.x - vb.minX,
        y: anchor.y - vb.minY,
        width: anchor.width,
        height: anchor.height,
      };
      const localBounds: StageBounds = {
        width: vb.width - vb.minX,
        height: vb.height - vb.minY,
        margin: vb.margin,
      };
      const placed = placeFloatingRect(localAnchor, size, localBounds, gap, 'top');
      return {
        ...placed,
        left: placed.left + vb.minX,
        top: placed.top + vb.minY,
      };
    };

    const primaryBubble = quitPlea.isVisible ? quitPlea.element
      : inputBubble.isOpen ? inputBubble.element
      : speechBubble.isVisible ? speechBubble.element : null;
    const primarySize = primaryBubble ? {
      width: primaryBubble.offsetWidth || (quitPlea.isVisible ? 136 : inputBubble.isOpen ? 168 : 128) * scale,
      height: primaryBubble.offsetHeight || (quitPlea.isVisible ? 42 : inputBubble.isOpen ? 66 : 22) * scale,
    } : null;
    if (primaryBubble && primarySize) {
      applyPlacedRect(primaryBubble, placeInVisible(bigAnchor, primarySize));
    }

    // 4. Session Tray above Big Cat (auto-flips/shifts if constrained)
    if (sessionTray.isOpen) {
      const traySize = {
        width: sessionTray.element.offsetWidth || 164 * scale,
        height: sessionTray.element.offsetHeight || 96 * scale,
      };
      applyPlacedRect(sessionTray.element, placeInVisible(bigAnchor, traySize));
    }

    // 4b. Dev animation preview panel above Big Cat (dev mode only)
    if (devPreviewPanel?.isOpen) {
      const previewSize = {
        width: devPreviewPanel.element.offsetWidth || 166 * scale,
        height: devPreviewPanel.element.offsetHeight || 128 * scale,
      };
      applyPlacedRect(devPreviewPanel.element, placeInVisible(bigAnchor, previewSize));
    }

    // 7. Pixel Context Menu anchored beside the cat on the roomier screen side (never pushes the cat)
    if (contextMenu.isVisible) {
      const menuGapPx = Math.round(CONTEXT_MENU_GAP_NATIVE * scale);
      const anchorX =
        contextMenuSide === 'left'
          ? Math.round(stagePad.x * scale - menuGapPx)
          : Math.round((stagePad.x + bigAtlas.nativeSize.w) * scale + menuGapPx);
      const pointer = {
        x: anchorX,
        y: Math.round(stageOffsetY + contextMenuAnchorContentY * scale),
      };
      const menuBounds = visibleBounds(Math.round(4 * scale));
      contextMenu.updateLayout(pointer, menuBounds, scale, contextMenuSide);
    }

    const rightPanel = getRightSidePanel();
    if (rightPanel) {
      const panelW = rightPanel.element.offsetWidth || rightPanel.width * scale;
      const panelH = rightPanel.element.offsetHeight || rightPanel.height * scale;
      const desiredLeft = Math.round(
        (stagePad.x + bigAtlas.nativeSize.w + 3) * scale,
      );
      const desiredTop = Math.round(bigY + (bigH - panelH) / 2);
      const maxTop = Math.max(margin, lastStageH - panelH - margin);
      const top = Math.round(Math.min(maxTop, Math.max(margin, desiredTop)));
      rightPanel.element.style.left = `${clampLeft(desiredLeft, panelW, margin)}px`;
      rightPanel.element.style.top = `${top}px`;
      rightPanel.element.dataset.placement = 'right';
    }
  };

  const applySettings = (next: Settings): void => {
    settings = next;
    stagePad = {
      x: normalStagePad.x + leftExtraNative,
      top: normalStagePad.top + margin.y,
      bottom: normalStagePad.bottom + margin.y,
    };
    sfx.setVolume(next.soundVolume);
    sfx.setVoice(next);
    syncMute();
    hoverBar.setHideLabel(toggleLabel(next));
    const rm = isReducedMotion();
    if (rm && !lastReducedMotion) {
      snapAllToFirstFrame();
    }
    lastReducedMotion = rm;
    syncCssGlobals();
    syncStageDimensions();
    positionUiElements();
  };

  reducedMotionQuery.addEventListener('change', () => {
    const rm = isReducedMotion();
    if (rm && !lastReducedMotion) {
      snapAllToFirstFrame();
    }
    lastReducedMotion = rm;
    syncCssGlobals();
  });

  const applySessions = (payload: SessionsPayload): void => {
    const now = performance.now();
    const bound = payload.main?.bound?.conversationId;
    const seq = payload.main?.userInputSeq ?? 0;
    if (bound && bound === mainId && seq > userInputSeq && !dndActive && !userHidden && !document.hidden) {
      rest.request(now,isReducedMotion());
    }
    userInputSeq = seq;
    if (mainId !== bound) {
      rest.stopTalking(now);
      mainId = bound;
      phone.reset();
      phoneTime = undefined;
      mainStatus = undefined;
      taskCheer.change(undefined,now);
      speechBubble.hide();
      closeAllStatusCards();
      bigCat.setThinking(false, now);
    }
    inputBubble.setMain(payload.main);
    if (!userHidden && bound && restoreDraft) {
      restoreDraft=false;
      inputBubble.open();
    }
    if (mainId && payload.aggregate !== mainStatus) {
      mainStatus = payload.aggregate;
      phone.change(mainStatus,now);
      taskCheer.change(mainStatus,now);
      bigCat.setThinking(mainStatus === 'thinking' || mainStatus === 'working', now);
      if(rest.quiet)rest.sleep.notice(now);
      if (!phone.active && (mainStatus === 'waiting' || mainStatus === 'maybe-waiting')) reportBigCat('waiting', now);
      if (mainStatus === 'error') reportBigCat(mainStatus, now);
    }
    if (!miniBusy && !rest.quiet && !dndActive && !speechIsObstructed()) {
      const report = payload.shown.find(view =>
        ['waiting','maybe-waiting','done','error'].includes(view.status) &&
        allSessions.find(prev=>prev.id===view.id)?.status !== view.status);
      if (report) window.pet?.miniCard?.(report.id,true);
    }
    overflowCount = payload.overflow;
    allSessions = payload.all && payload.all.length > 0 ? payload.all : payload.shown;

    shownIds = new Set(payload.shown.map(s=>s.id));
    overflowBadge.setCount(overflowCount);
    sessionTray.setSessions(allSessions);
    refreshHoverBarState();
    syncStageDimensions();
    positionUiElements();
  };

  const isOverBigCat = (x: number, y: number): boolean => {
    if (bigRenderedWithActor3d) {
      if(rest.sleep.inNest && workArea && !rest.sleep.held){
        const screenX=workArea.x+(stagePad.x-leftExtraNative+x)*settings.scale;
        const area=workArea.workArea;
        if(screenX<area.x || screenX>=area.x+area.width)return false;
      }
      const hit3d = actor3d.has(x, y, actorAlignment);
      if (hit3d !== null) {
        return hit3d;
      }
    }
    const player = activeBigMode === 'puppet' && bigPuppetPlayer ? bigPuppetPlayer : bigPlayer;
    return player.alphaAt(x, y) > 0;
  };

  const hitTest = (clientX: number, clientY: number): 'big' | string | null => {
    const scale = settings.scale;
    if (!bigRenderedWithActor3d && actor3d.state !== 'failed') return null;
    const nx = clientX / scale;
    const ny = (clientY - stageOffsetY) / scale;

    if (isOverBigCat(nx - stagePad.x, ny - stagePad.top)) {
      return 'big';
    }

    return null;
  };

  const isInBigFeetZone = (clientX: number, clientY: number): boolean => {
    const scale = settings.scale;
    const nx = clientX / scale;
    const ny = (clientY - stageOffsetY) / scale;
    const bigX = stagePad.x;
    const bigY = stagePad.top;
    const bigW = bigAtlas.nativeSize.w;
    const bigH = bigAtlas.nativeSize.h;
    return (
      nx >= bigX - 6 &&
      nx <= bigX + bigW + 6 &&
      ny >= bigY + bigH * 0.42 &&
      ny <= bigY + bigH + HOVER_BAR_SPACE
    );
  };

  const toBigNative = (clientX: number, clientY: number): { x: number; y: number } => {
    const scale = settings.scale;
    return {
      x: clientX / scale - stagePad.x,
      y: (clientY - stageOffsetY) / scale - stagePad.top,
    };
  };

  const dragPivot = (
    hit: 'big' | string,
    clientX: number,
    clientY: number,
  ): { x: number; y: number } => {
    if (hit !== 'big') {
      return {
        x: bigAtlas.nativeSize.w / 2,
        y: Math.round(bigAtlas.nativeSize.h * 0.25),
      };
    }
    const native = toBigNative(clientX, clientY);
    return {
      x: Math.min(Math.max(native.x, 0), bigAtlas.nativeSize.w - 1),
      y: Math.min(Math.max(native.y, 0), bigAtlas.nativeSize.h - 1),
    };
  };

  const releaseCaptureSafe = (pointerId: number): void => {
    try {
      canvas.releasePointerCapture(pointerId);
    } catch {
      // Ignore release errors
    }
  };

  const finishDrag = (now: number, event: MouseEvent, allowThrow: boolean): void => {
    if (!dragState) return;
    const state = dragState;
    dragState = null;
    releaseCaptureSafe(state.pointerId);

    if (state.dragging) {
      if(state.basketOffset!==undefined && allowThrow)
        tidy.dropped(now,rest.quiet,state.basketOffset);
      bodyRun?.physics.reset();
      bodyRun = null;
      bodyDeform = { ...ZERO_DEFORM };
      if (!state.basket) setBigCatDragged(false, now);
      handCursor(canvas,false);
      const shift = state.basket ? undefined : actor3d.releaseGrab(now);
      const pet = window.pet;
      if (shift) pet?.moveBy(shift.x*settings.scale,shift.y*settings.scale);
      if (pet) {
        pendingDrop = state;
        const { vx, vy } = dragReleaseVelocity([
          ...state.samples,
          { x: event.screenX, y: event.screenY, at: now },
        ]);
        const canThrow = !state.basket && allowThrow && !dndActive;
        void pet.getWorkArea().then((area) => {
          if (pendingDrop !== state) return;
          pendingDrop = null;
          workArea = area;
          const body = startBody(area, performance.now(), true, true);
          body.physics.release(canThrow ? vx : 0, canThrow ? vy : 0, now);
        }).catch((error: unknown) => {
          if (pendingDrop !== state) return;
          pendingDrop = null;
          console.error('[physics] Failed to read drag release position:', error);
          rest.land(performance.now(),false,Date.now());
          actor3d.endGrab();
          updateGrabStage();
          pet.dragEnd();
          roam.onDragDropped();
        });
      } else {
        actor3d.endGrab();
        updateGrabStage();
        roam.onDragDropped();
      }
    }

    const hit = hitTest(event.clientX, event.clientY);
    setInteractive(hit !== null);
  };

  const cancelActiveRub = (now: number): void => {
    rest.release(now,Date.now(),true);
    const pointerId = rubSession.activePointerId ?? rubPress?.pointerId;
    rubPress = null;
    rubSession.cancel(now);
    if (pointerId !== undefined) releaseCaptureSafe(pointerId);
  };

  // Global pointermove so both canvas sprites AND #ui-root controls coordinate click-through cleanly.
  window.addEventListener('pointermove', (e: PointerEvent) => {
    if (dragState && dragState.pointerId === e.pointerId) {
      const now = performance.now();
      dragState.samples.push({ x: e.screenX, y: e.screenY, at: now });
      while (dragState.samples.length > 2 && dragState.samples[1].at <= now - DRAG_RELEASE_MS) {
        dragState.samples.shift();
      }
      const totalDx = e.screenX - dragState.startScreenX;
      const totalDy = e.screenY - dragState.startScreenY;
      if (!dragState.dragging && isDrag(totalDx, totalDy)) {
        dragState.dragging = true;
        if(dragState.basket){
          bodyRun=pendingDrop=null;
          nestPin=undefined;
          bodyDeform={...ZERO_DEFORM};
          window.pet?.startCarry?.();
          roam.onDragStarted();
          rest.sleep.carrying=true;
        }else setBigCatDragged(true, now, dragState.pivot);
      }
      if (dragState.dragging) {
        const stepDx = e.screenX - dragState.lastScreenX;
        const stepDy = e.screenY - dragState.lastScreenY;
        dragState.lastScreenX = e.screenX;
        dragState.lastScreenY = e.screenY;
        if(dragState.basket){
          moveBasket(dragState);
          if(!dndActive && dragState.basket.shaken(e.screenX,e.screenY,now))rest.sleep.shake(now);
          return;
        }
        if (stepDx !== 0 || stepDy !== 0) {
          bodyRun?.physics.drag(stepDx, stepDy, now);
          pendingChainImpulseX += stepDx / settings.scale;
          pendingChainImpulseY += stepDy / settings.scale;
          window.pet?.moveBy(stepDx, stepDy);
          if (workArea) {
            workArea = { ...workArea, x: workArea.x + stepDx, y: workArea.y + stepDy };
          }
        }
      }
      return;
    }

    if (rubPress?.pointerId === e.pointerId) {
      if(rest.pressing){
        const now = performance.now();
        const last = rest.sleep.last;
        rest.move(e.screenX-rubPress.screenX,e.screenY-rubPress.screenY,now,
          bigRenderedWithActor3d?actor3d.capture(toBigNative(e.clientX,e.clientY),actorAlignment)?.kind:undefined);
        if (last !== rest.sleep.last && rest.sleep.last?.kind === 'nuzzle') gentleSince ??= now;
        brush(e,now);
        return;
      }
      if (!isDrag(e.screenX - rubPress.screenX, e.screenY - rubPress.screenY)) return;
      const start = rubPress;
      rubPress = null;
      rubPoint = {x:start.x-actorAlignment.offsetX,y:start.y-actorAlignment.offsetY};
      const zone = rubSession.start(e.pointerId, performance.now(), start.x, start.y, start.screenX, start.screenY);
      canvas.dataset.lastPetZone = zone;
    }

    if (rubSession.isActive && rubSession.activePointerId === e.pointerId) {
      const now = performance.now();
      if (
        window.innerWidth > 0 &&
        window.innerHeight > 0 &&
        (e.clientX < 0 ||
          e.clientY < 0 ||
          e.clientX > window.innerWidth ||
          e.clientY > window.innerHeight)
      ) {
        cancelActiveRub(now);
        setInteractive(false);
        return;
      }

      const { x, y } = toBigNative(e.clientX, e.clientY);
      if (!isOverBigCat(x,y)) return;
      brush(e,now);
      const point = { x:x-actorAlignment.offsetX, y:y-actorAlignment.offsetY };
      rubPoint = point;
      const res = rubSession.move(e.pointerId, now, x, y, e.screenX, e.screenY);
      if (res && !res.stroked) {
        bigCat.petting.move(now,res.zone,point);
      }
      if (res?.stroked) {
        canvas.dataset.lastPetZone = res.zone;
        console.debug('[pet]', res.zone, {
          x: Math.round(x),
          y: Math.round(y),
          patienceSeconds: Number(bigCat.patience.toFixed(2)), comfort: bigCat.petting.comfort,
        });
      }
      return;
    }

    const overUi =
      e.target instanceof Element && e.target.closest('.px-interactive') !== null;

    if (overUi) {
      setInteractive(true);
      return;
    }

    const hit = hitTest(e.clientX, e.clientY);
    canvas.classList.toggle('basket-rim',rest.sleep.sleeping && hit==='big' && bigRenderedWithActor3d &&
      actor3d.onBasket(toBigNative(e.clientX,e.clientY),actorAlignment));
    setInteractive(hit !== null);

    if (contextMenu.isOpen) {
      return;
    }

    hoverOverBigFeet = (!rest.sleep.inNest || hit==='big') && isInBigFeetZone(e.clientX, e.clientY);
    updateHoverBarVisibility();

  });

  // Prevent Windows middle-click auto-scroll and allow middle-button drag to interrupt an active rub.
  canvas.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button !== 1) return;
    e.preventDefault();
    if (rubSession.isActive || rubPress) {
      const now = performance.now();
      const activePointerId = rubSession.activePointerId ?? rubPress?.pointerId;
      rest.release(now,Date.now(),true);
      rubPress = null;
      rubSession.cancel(now);
      if (activePointerId !== undefined) {
        const pivot = dragPivot('big', e.clientX, e.clientY);
        dragState = {
          pointerId: activePointerId,
          button: 1,
          hit: 'big',
          anchor: bigRenderedWithActor3d ? actor3d.capture(toBigNative(e.clientX,e.clientY),actorAlignment) : null,
          pivot,
          startScreenX: e.screenX,
          startScreenY: e.screenY,
          lastScreenX: e.screenX,
          lastScreenY: e.screenY,
          dragging: true,
          samples: [{ x: e.screenX, y: e.screenY, at: now }],
        };
        setBigCatDragged(true, now, pivot);
      }
    }
  });

  canvas.addEventListener('auxclick', (e: MouseEvent) => {
    if (e.button === 1) {
      e.preventDefault();
    }
  });

  window.addEventListener('mouseup', (e: MouseEvent) => {
    if (e.button === 1 && dragState && dragState.button === 1) {
      finishDrag(performance.now(), e, true);
    }
  });

  window.addEventListener('pointerdown',()=>tidy.interrupt(performance.now()),true);
  canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (hit) roam.stopStroll();
    const rim=hit==='big' && bigRenderedWithActor3d && actor3d.onBasket(toBigNative(e.clientX,e.clientY),actorAlignment);
    const basket=rim && rest.sleep.sleeping && (e.button===0 || e.button===1);
    const action = basket ? 'drag' : classifyPointerDown(e.button, e.altKey, hit);
    if (!action || !hit || (basket && !workArea)) return;

    if (e.button === 1) {
      e.preventDefault();
    }

    const now = performance.now();
    if (action === 'drag') {
      cancelActiveRub(now);
    }

    setInteractive(true);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }

    if (action === 'drag') {
      dragState = {
        pointerId: e.pointerId,
        button: e.button,
        hit,
        basketOffset:rim ? tidyBed?.x??0 : undefined,
        basket:basket && workArea ? new BasketCarry(workArea,e.screenX,e.screenY,now) : undefined,
        anchor: !basket && hit === 'big' && bigRenderedWithActor3d
          ? actor3d.capture(toBigNative(e.clientX,e.clientY),actorAlignment) : null,
        pivot: dragPivot(hit, e.clientX, e.clientY),
        startScreenX: e.screenX,
        startScreenY: e.screenY,
        lastScreenX: e.screenX,
        lastScreenY: e.screenY,
        dragging: false,
        samples: [{ x: e.screenX, y: e.screenY, at: now }],
      };
      return;
    }

    if (action === 'rub') {
      phone.interrupt(now);
      bigCat.markWakeEvent(now);
      resetBodyDeform(now, true);
      const { x, y } = toBigNative(e.clientX, e.clientY);
      rest.touch(now);
      if(rest.sleep.sleeping){
        const part=bigRenderedWithActor3d?actor3d.capture({x,y},actorAlignment)?.kind:undefined;
        rest.press(x<bigAtlas.nativeSize.w/2?-1:1,part==='waist'||part==='tail');
      }
      gentleSince = undefined;
      previousStroke = {x:e.screenX,y:e.screenY,at:now};
      rubPress = { pointerId: e.pointerId, screenX: e.screenX, screenY: e.screenY, x, y };
      return;
    }
  });

  const finishPointer = (e: PointerEvent, allowClick: boolean): void => {
    const now = performance.now();

    if (dragState && dragState.pointerId === e.pointerId) {
      finishDrag(now, e, allowClick);
      return;
    }

    if (rubPress?.pointerId === e.pointerId) {
      const press = rubPress;
      rubPress = null;
      releaseCaptureSafe(e.pointerId);
      const hit = hitTest(e.clientX, e.clientY);
      if(rest.pressing){
        rest.move(e.screenX-press.screenX,e.screenY-press.screenY,now);
        rest.release(now,Date.now(),!allowClick);
        setInteractive(hit!==null);
        return;
      }
      if (
        allowClick && hit === 'big' && workArea &&
        !isDrag(e.screenX - press.screenX, e.screenY - press.screenY)
      ) {
        const body = bodyRun ?? startBody(workArea, now, false);
        body.physics.click(now);
        sfx.thud(0.15);
        pendingChainImpulseY += 3.5;
        noteUserInteraction(now);
      }
      setInteractive(hit !== null);
      return;
    }

    if (rubSession.isActive && rubSession.activePointerId === e.pointerId) {
      releaseCaptureSafe(e.pointerId);
      if (allowClick) {
        const { x, y } = toBigNative(e.clientX, e.clientY);
        const zone = rubSession.end(e.pointerId, now, x, y, e.screenX, e.screenY);
        if (zone !== null) {
          canvas.dataset.lastPetZone = zone;
          console.debug('[pet]', zone, {
            x: Math.round(x),
            y: Math.round(y),
            patienceSeconds: Number(bigCat.patience.toFixed(2)), comfort: bigCat.petting.comfort,
          });
        }
      } else {
        rubSession.cancel(now, e.pointerId);
      }

      const hit = hitTest(e.clientX, e.clientY);
      setInteractive(hit !== null);
      return;
    }

  };

  canvas.addEventListener('pointerup', (e: PointerEvent) => {
    finishPointer(e, true);
  });

  canvas.addEventListener('pointercancel', (e: PointerEvent) => {
    finishPointer(e, false);
  });

  canvas.addEventListener('lostpointercapture', (e: PointerEvent) => {
    if ((dragState?.pointerId === e.pointerId || rubSession.activePointerId === e.pointerId ||
        rubPress?.pointerId === e.pointerId)) {
      finishPointer(e,false);
    }
  });

  document.addEventListener('pointerleave', () => {
    cancelActiveRub(performance.now());
    if (!dragState) {
      hoverOverBigFeet = false;
      hoverOverBar = false;
      updateHoverBarVisibility();
      setInteractive(false);
    }
  });

  window.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (!contextMenu.isOpen) return;
      if (e.target instanceof Node && contextMenu.element.contains(e.target)) {
        return;
      }
      contextMenuOpenSeq++;
      contextMenu.close();
      if (e.button === 0) {
        e.stopPropagation();
      }
    },
    true,
  );

  window.addEventListener('blur', () => {
    const now = performance.now();
    cancelActiveRub(now);
    resetBodyDeform(now, true);
    if (contextMenu.isOpen) {
      contextMenuOpenSeq++;
      contextMenu.close({ immediate: true });
    }
  });

  canvas.addEventListener('contextmenu', (e: MouseEvent) => {
    e.preventDefault();
    const hit = hitTest(e.clientX, e.clientY);
    if (hit === null) {
      if (contextMenu.isOpen) {
        contextMenuOpenSeq++;
        contextMenu.close();
      }
      return;
    }
    resetBodyDeform(performance.now(), true);

    openMenu(e.clientY);
  });

  let restoreDraft = false;
  function chooseMain(restore=false) {
    restoreDraft=restore;
    openMenu(stageOffsetY+stagePad.top*settings.scale,true);
  }
  function openMenu(clientY:number,choose=false){
    const scale=settings.scale;
    contextMenuAnchorContentY = (clientY - stageOffsetY) / scale;
    const show=(state:MenuState)=>{
      const menuGapPx = Math.round(CONTEXT_MENU_GAP_NATIVE * scale);
      const pointer = {
        x:
          contextMenuSide === 'left'
            ? Math.round(stagePad.x * scale - menuGapPx)
            : Math.round((stagePad.x + bigAtlas.nativeSize.w) * scale + menuGapPx),
        y: Math.round(stageOffsetY + contextMenuAnchorContentY * scale),
      };
      const activity=rest.sleep.sleeping?'睡着了':phone.active || mainStatus==='working' || mainStatus==='thinking'?'在干活':
        rest.quiet?'有点困':'在发呆';
      contextMenu.open({...state,activity},pointer,workArea?.workArea);
      if(choose)contextMenu.openSubmenuById('mainSession');
    };
    const seq = ++contextMenuOpenSeq;

    const fallbackState: MenuState = {
      visible: true,
      toggleShortcut:settings.toggleShortcut,shortcutTaken:settings.shortcutTaken,
      scale: settings.scale,
      chatter: settings.chatter,
      screenWatch: settings.screenWatch,
      soundVolume: settings.soundVolume,
      soundMuted: settings.soundMuted,
    };

    const menuPromise = window.pet?.getMenuState
      ? window.pet.getMenuState().catch(() => fallbackState)
      : Promise.resolve(fallbackState);
    const areaPromise = window.pet?.getWorkArea
      ? window.pet.getWorkArea().catch(() => null)
      : Promise.resolve(null);

    if (window.pet) {
      void Promise.all([menuPromise, areaPromise]).then(([state, freshArea]) => {
        if (seq !== contextMenuOpenSeq) return;
        if (freshArea) workArea = freshArea;
        show(state ?? fallbackState);
      });
    } else {
      show(fallbackState);
    }
  }

  // Subscribe to IPC updates from main process
  syncCssGlobals();

  const isUserInteracting = (): boolean =>
    rubSession.isActive ||
    rubPress !== null ||
    Boolean(dragState?.dragging) ||
    pendingDrop !== null ||
    Boolean(bodyRun?.movesWindow) ||
    bigCat.dragPhase !== 'none' ||
    inputBubble.isOpen ||
    contextMenu.isOpen || reaction.settings ||
    quitPlea.isVisible;

  const speechIsObstructed = (): boolean =>
    document.hidden || isUserInteracting() || memoryPanel.isOpen || historyPanel.isOpen ||
    sessionTray.isOpen || speechBubble.isVisible || Boolean(devPreviewPanel?.isOpen);

  window.pet?.onCursor?.((cursor) => {
    if (!document.hidden) gazeCursor = cursor;
    if((rest.sleep.inNest || tidyBed) && !isUserInteracting() && !dragState && cursor){
      const x=(cursor.x+stagePad.x)*settings.scale;
      const y=(cursor.y+stagePad.top)*settings.scale+stageOffsetY;
      const ui=document.elementFromPoint(x,y)?.closest('.px-interactive');
      setInteractive(!!ui || hitTest(x,y)!==null);
    }
  });
  window.pet?.onVisibility?.(visible=>{
    userHidden=!visible;
    if(userHidden)reaction.sample(performance.now(),false,true);
    const now=performance.now();
    rest.pause('user-hide',userHidden,now,Date.now());
    syncMute();
    if(visible){
      rest.touch(now);
      return;
    }
    contextMenuOpenSeq++;
    historyOpenSeq++;
    hoverOverBigFeet=hoverOverBar=false;
    hoverBar.setVisible(false);
    contextMenu.close({immediate:true});
    inputBubble.close();
    historyPanel.close();
    memoryPanel.close();
    sessionTray.close();
    devPreviewPanel?.close();
    closeAllStatusCards();
    quitPlea.cancel();
    speechBubble.hide();
    cancelActiveRub(now);
    resetBodyDeform(now,true);
    bodyRun=null;
    bodyAirborne=false;
    roam.stopStroll();
    tidy.interrupt(now);
    rest.hide(now,Date.now());
    bigCat.cancelPerformances();
    updateGrabStage();
    changeVoice();
    gazeCursor=null;
    miniLook=undefined;
    setInteractive(false);
  });

  document.addEventListener('visibilitychange', () => {
    rest.pause('hidden',document.hidden,performance.now(),Date.now());
    syncMute();
    if (document.hidden) {
      const now = performance.now();
      tidy.interrupt(now);
      cancelActiveRub(now);
      resetBodyDeform(now,true);
      updateGrabStage();
      roam.stopStroll();
      entering = true;
      quitPlea.cancel();
      changeVoice();
      gazeCursor = null;
      gaze?.update(performance.now(), null, { busyWithOtherAnim: true, overCat: false });
    }
  });

  let showingUnread=false;
  let showUnread:(()=>void)|undefined;
  if (window.pet) {
    window.pet.onMiniAttention?.(({busy,look,lifted,rubbed})=>{
      miniBusy=busy;
      if(busy)roam.stopStroll();
      if(rubbed)rememberEvent('用户摸了小猫');
      if(!look || rest.quiet || dndActive)return;
      const now=performance.now();
      const reaction=lifted && !speechIsObstructed() ? jealousy.react(now) : undefined;
      const until=Math.max(now+(reaction==='' ? 2500 : 1600),miniLook?.until ?? 0);
      miniLook={cursor:toBigNative(look.x-window.screenX,look.y-window.screenY),until};
      if(reaction)speechBubble.show(reaction);
    });
    window.pet.onSettings(applySettings);
    window.pet.onSessions(applySessions);
    window.pet.onTurnComplete?.((id,valid)=>rest.completed(id,valid,performance.now(),Date.now()));
    window.pet.onRestPause?.((reason,on)=>{
      rest.pause(reason,on,performance.now(),Date.now());
      syncMute();
    });
    window.pet.onMainBubble(message=>{
      if(message.unread || userHidden || document.hidden || unread.length || ((showingUnread || rest.sleep.forWork) && speechBubble.isVisible)){
        unread.push(message);
        refreshHoverBarState();
      }else{
        showingUnread=false;
        showMainMessage(message);
      }
    });
    function showMainMessage(message:MainBubble){
      rest.bubble(message,performance.now(),({ kind: source, text: raw, retryId, choose }) => {
        tidy.interrupt(performance.now());
        // The initial choose-main prompt also arrives as a "say".
        const kind = choose || retryId ? 'notice' : source;
        const text = plainText(raw);
        phone.bubble(kind==='reply' || kind==='say',performance.now(),()=>{
          if (inputBubble.isOpen && kind !== 'notice') {
            inputBubble.setPreviewReply(kind === 'os' ? '（心声）' + text : text, kind !== 'os');
            if (kind === 'os') sfx.say(text,true);
            return;
          }
          const action = choose ? () => chooseMain() : retryId ? () => window.pet?.retryMain(retryId) : kind === 'reply' ? () => {
            inputBubble.open();
            inputBubble.setPreviewReply(text);
          } : undefined;
          speechBubble.showMain(kind,text,action,choose?'绑定会话':undefined);
          if (kind === 'os') speakBubble(text,true);
        });
      });
    }
    showUnread=()=>{
      if(!unread.length || speechIsObstructed())return;
      if(phone.active){phone.interrupt(performance.now());return}
      showingUnread=true;
      showMainMessage(unread.shift()!);
      refreshHoverBarState();
    };
    window.pet.onChatAppended?.((entry: ChatEntry) => {
      historyPanel.appendEntry(entry);
    });
    window.pet.onMemoryChanged?.(() => {
      void memoryPanel.handleMemoryChanged();
    });
    window.pet.onSummon?.(async action=>{
      // The bridge can be ready several seconds before the nest and wave rig.
      if(!isReducedMotion() && !actor3d.isReady)await actor3d.whenReady();
      const now=performance.now();
      if(action==='keep'){
        quitPlea.stay();
        return;
      }
      if(action==='ping'){
        rest.touch(now);
        rest.sleep.interrupt(now);
        bigCat.setDozing(false);
        bigCat.playPerformance('wave_oh',2000,now);
        return;
      }
      tidy.interrupt(now);
      cancelActiveRub(now);
      resetBodyDeform(now,true);
      updateGrabStage();
      roam.stopStroll();
      roam.interruptRetreat();
      window.pet?.cancelWalk?.();
      quitPlea.requestLeave(action==='host-closed'?QUIT_HOST_LINES:undefined);
    });
    window.pet.onConfirmQuit(() => {
      quitPlea.requestQuit();
    });
    window.pet.onWalkState?.((state: WalkState) => {
      if (state.walking && walkState) {
        const dx = state.x - walkState.x;
        if (dx !== 0) {
          pendingChainImpulseX += (dx / settings.scale) * 2.5;
        }
      }
      walkState = state;
      if (workArea && !dragState?.dragging && !pendingDrop) {
        workArea = { ...workArea, x: state.x, y: state.y };
        positionHoverBar();
      }
    });
    window.pet.onWorkArea(applyWorkArea);
    window.pet.onDndState?.((state: DndState) => {
      dndActive = Boolean(state?.dnd);
      userBusy = Boolean(state?.busy);
      sfx.setDnd(dndActive);
      if (!dndActive) {
        syncPurr(performance.now());
      }
    });
    window.pet.onPerform(({ action, cursorX, dnd, waitForSpeech }) =>
      executePerform(action, {
        atlas: bigAtlas,
        brain: bigCat,
        mood,
        roam,
        now: performance.now(),
        cursorX,
        dnd: dnd || dndActive,
        interacting: rest.quiet || isUserInteracting() || devPreviewAnim !== null,
        waitForSpeech,
        canMove: () => !rest.quiet && !dndActive && !isUserInteracting() && devPreviewAnim === null,
      }),
    );
    window.pet.setPerformCatalog(buildPerformCatalog(bigAtlas));

    const [initialSettings, initialSessions, initialWalkState, initialArea] = await Promise.all([
      window.pet.getSettings(),
      window.pet.getSessions(),
      window.pet.getWalkState?.() ?? Promise.resolve(null),
      window.pet.getWorkArea?.() ?? Promise.resolve(null),
    ]);
    if (initialSettings) {
      applySettings(initialSettings);
    }
    if (initialSessions) {
      applySessions(initialSessions);
    }
    if(initialArea)applyWorkArea(initialArea);
    if (initialWalkState) {
      walkState = initialWalkState;
    }
  } else {
    syncStageDimensions();
    positionUiElements();
  }

  window.setInterval(() => {
    if (!document.hidden && !rest.suspended && (bigRenderedWithActor3d || actor3d.state==='failed')) window.pet?.activity(mood.summary(),miniBusy || speechIsObstructed());
  }, 1000);

  let lastPerformanceSequence = bigCat.performanceSequence;
  let wasLooking = false;
  let lastGazeRewardAt = -Infinity;
  let lastWalkSample: WalkAnimSample | null = null;
  let nextPetMoodAt = 0;
  let lastWalkScreenX: number | null = null;
  let wasDizzy = false;
  let wasInDizzySequence = false;

  const stillStage = new Cadence();
  const renderLoop = (now: number): void => {
    if(rest.suspended || document.hidden){requestAnimationFrame(renderLoop);return;}
    // On high-refresh displays, a stationary frame has no intermediate
    // physics to advance. Resume immediately on input or a mode transition.
    if(!stillStage.due(now,FPS.active) && !unread.length && !dragState && !bodyRun &&
      !phone.active && !tidy.active && !roam.isRoaming && !walkState?.walking &&
      !speechIsObstructed() && !pendingActor3dRestart && !actor3d.grabbing &&
      !rest.sleep.roused && bigCat.petting.phase==='idle' && !devPreviewAnim &&
      (rest.sleep.sleeping || (!rest.quiet && lastBigAnimName==='idle'))){
      requestAnimationFrame(renderLoop);
      return;
    }
    if(unread.length)showUnread?.();
    if ((window.devicePixelRatio||1)!==stageRatio) syncStageDimensions();
    const reduced = isReducedMotion();
    advanceBody(now);

    const dtMs = Math.max(0, now - lastPipelineAt);
    lastPipelineAt = now;
    if (reduced) {
      pendingChainImpulseX = 0;
      pendingChainImpulseY = 0;
      bigPipeline.resetChains();
    } else if (dtMs > 0) {
      const ticks = Math.max(1e-3, Math.min(dtMs, 250) / (1000 / 60));
      const vx = pendingChainImpulseX / ticks;
      const vy = pendingChainImpulseY / ticks;
      pendingChainImpulseX = 0;
      pendingChainImpulseY = 0;
      bigPipeline.step(dtMs, { vx, vy });
    }

    const pet = bigCat.petting;
    const wall=Date.now();
    const scale=settings.scale;
    const room=workArea && actor3d.canNest && !reduced ? {
      ...workArea.workArea,windowX:workArea.x,scale,
      center:workArea.x+(stagePad.x-leftExtraNative+actorAlignment.offsetX+64)*scale,
    }:undefined;
    const previousPhase=rest.sleep.phase;
    rest.step(now,wall,{room,shaken:actor3d.shaken,interacting:isUserInteracting(),
      blocked:isUserInteracting() || roam.isRoaming || (!rest.walking && !!walkState?.walking) ||
        // Background hooks can report work during nodding or nesting.
        // Only a fresh request interrupts sleep already in progress.
        devPreviewAnim!==null || (!rest.quiet && (mainStatus==='working' || mainStatus==='thinking'))});
    const free=canTidy(mainStatus,phone.active,reduced,speechIsObstructed() || !!dragState || !!devPreviewAnim || !!roam.restSide ||
      dndActive || miniBusy || roam.isRoaming || (!!walkState?.walking && !tidy.walking));
    if(rest.sleep.phase==='packing' && previousPhase!=='packing'){
      rest.sleep.leaveNest=tidy.prepare(now,room,previousPhase==='waking',!free || rest.sleep.forWork);
    }
    roam.updatePet(now,pet,dndActive || reduced);
    rest.petProgress(wall);
    if (!pet.rubbing && rubSession.isActive) cancelActiveRub(now);
    if (pet.moving && now>=nextPetMoodAt) {
      mood.apply({kind:pet.annoyed ? 'pet_annoyed' : 'pet_enjoy'},now);
      bigCat.setMood(mood.mood,now);
      nextPetMoodAt = now+PET.moodEvery;
    }

    // The phone is a 3D main-session action. The fallback atlas still gets
    // its original think/idle keys, and direct manipulation always wins.
    phoneTime=phone.draw(now,!actor3d.isReady || rest.quiet || actor3d.drawingNest || dndActive || !!devPreviewAnim ||
      !!dragState || actor3d.grabbing || bigCat.dragPhase!=='none' || !!rubPress ||
      rubSession.isActive || pet.phase!=='idle' || quitPlea.isVisible ||
      (!!miniLook && now<miniLook.until),reduced);

    const completion=taskCheer.take(phone.active);
    if (completion) reportBigCat('done',now,completion==='big');

    // Advance roaming state before big cat updates its animation
    roam.update(now, {
      wantsRoam: !rest.quiet && !tidy.active && bigCat.wantsRoam,
      dnd: dndActive || reduced || rest.quiet || mainStatus === 'working' ||
        mainStatus === 'thinking' || mainStatus === 'waiting' || mainStatus === 'maybe-waiting',
      busy: userBusy,
      interacting: speechIsObstructed() || !!dragState || miniBusy || !!phoneTime,
      dragging: Boolean(dragState?.dragging),
    });

    // Advance big cat
    if (miniLook && (now >= miniLook.until || rest.quiet || dndActive)) miniLook = undefined;
    const gazeAnim = miniLook
      ? `gaze_${pickGazeDir(miniLook.cursor.x-bigAtlas.nativeSize.w/2,miniLook.cursor.y-bigAtlas.nativeSize.h*.4)}` as const
      : roam.phase === 'lingering' ? null : gaze?.update(now, gazeCursor, {
      busyWithOtherAnim: document.hidden || devPreviewAnim !== null || bigCat.busyWithOtherAnim,
      overCat: gazeCursor !== null && isOverBigCat(gazeCursor.x, gazeCursor.y),
    }) ?? null;
    bigCat.setGaze(tidy.active ? null : gazeAnim);
    const blockIdle = tidy.active || !!phoneTime || speechBubble.isVisible || inputBubble.isOpen || quitPlea.isVisible || !!rubPress;
    const requested = devPreviewAnim ?? (roam.restSide && pet.phase==='idle' ? 'sulk' : bigCat.update(now,blockIdle));
    const exiting=rest.sleep.phase==='packing' && rest.sleep.leaveNest;
    const idle=free && !phoneTime && requested==='idle';
    if(tidy.pendingDrop && !rest.quiet && idle)tidy.prepare(now,room,false,false);
    tidy.step(now,room,!rest.quiet,idle || (free && exiting));
    tidyBed=room && !rest.quiet ? tidy.visual(now,room.center) : undefined;
    updateGrabStage();
    const rawBigAnim = tidy.walkAnim ?? requested;
    const dragPhase = bigCat.dragPhase;
    if (devPreviewAnim === null) {
      if (dragPhase === 'dizzy' && !wasDizzy) {
        sfx.dizzy();
      }
      const inDizzySequence = dragPhase === 'dizzy' || dragPhase === 'dizzy_annoyed';
      if (inDizzySequence && !wasInDizzySequence) {
        mood.apply({ kind: 'dizzy' }, now);
        bigCat.setMood(mood.mood, now);
        rememberEvent('刚被摔晕了');
      }
      wasDizzy = dragPhase === 'dizzy';
      wasInDizzySequence = inDizzySequence;
    }
    const looking = !contextMenu.isOpen && !reaction.settings && gazeAnim !== null && rawBigAnim === gazeAnim;
    if (looking && !wasLooking && now - lastGazeRewardAt >= 60_000) {
      lastGazeRewardAt = now;
      mood.apply({ kind: 'delta', delta: { curiosity: 5 } }, now);
      bigCat.setMood(mood.mood, now);
    }
    wasLooking = looking;
    const sel = selectBigPlayback(bigAtlas, rawBigAnim==='cheer@big' ? 'cheer' : rawBigAnim);
    const restart = lastPerformanceSequence !== bigCat.performanceSequence;
    lastPerformanceSequence = bigCat.performanceSequence;
    if (restart) pendingActor3dRestart = true;
    let activeFrameIndex = 0;
    if (sel.mode === 'puppet' && bigPuppetPlayer) {
      activeBigMode = 'puppet';
      bigPuppetPlayer.play(sel.anim, { restart, forceLoop: devPreviewAnim !== null });
      if (!reduced) {
        bigPuppetPlayer.update(now);
      }
      activeFrameIndex = bigPuppetPlayer.currentFrameIndex;
    } else {
      activeBigMode = 'sprite';
      bigPlayer.play(sel.anim, { restart });
      if (!reduced) {
        bigPlayer.update(now);
      }
      activeFrameIndex = bigPlayer.currentFrameIndex;
    }
    const stride = bigRenderedWithActor3d ? actor3d.controller.currentQuantized?.stride : undefined;
    const walkSample: WalkAnimSample = {
      anim: sel.anim,
      frameIndex: stride === undefined ? activeFrameIndex : walkFrameFromStride(stride),
    };
    if (shouldPlayWalkStep(lastWalkSample, walkSample)) {
      sfx.step();
    }
    lastWalkSample = walkSample;
    syncPurr(now);
    if (canvas.dataset.sleepPhase !== rest.sleep.phase) canvas.dataset.sleepPhase = rest.sleep.phase;
    const stageAnim = tidy.playing ? 'tidy-nest' : phoneTime ? 'phone' : (rawBigAnim==='idle_act_stretch' || rawBigAnim==='cheer@big') && actor3d.isReady ? rawBigAnim : sel.anim;
    if (canvas.dataset.bigAnim !== stageAnim) canvas.dataset.bigAnim = stageAnim;
    // Keep the atlas player primed with its own fallback if the 3D draw fails.
    lastBigAnimName = tidy.playing ? 'tidy-nest' : phoneTime ? 'phone'
      : phone.replying && rawBigAnim==='think' ? 'idle'
      : devPreviewAnim === null ? bigCat.preferredRubPose ?? rawBigAnim : rawBigAnim;
    lastRenderNow = now;
    if (rawBigAnim === 'walk_l' || rawBigAnim === 'walk_r') {
      const currScreenX =
        typeof window.screenX === 'number' && Number.isFinite(window.screenX)
          ? window.screenX
          : null;
      if (walkState?.walking && currScreenX !== null) {
        lastWalkDeltaNative =
          lastWalkScreenX !== null
            ? Math.abs(currScreenX - lastWalkScreenX) / Math.max(1, settings.scale)
            : 0;
        lastWalkScreenX = currScreenX;
      } else {
        lastWalkScreenX = null;
        // Stationary preview walk (e.g. devPreviewAnim): match RoamController's cruising speed.
        lastWalkDeltaNative = devPreviewAnim ? WALK_SPEED * (Math.min(dtMs, 100) / 1000) : 0;
      }
    } else {
      lastWalkScreenX = null;
      lastWalkDeltaNative = 0;
    }

    // Draw stage
    const hideShadow =
      bodyAirborne ||
      dragPhase === 'float' ||
      dragPhase === 'fall' ||
      dragPhase === 'land';
    // Only arm the stationary frame limit after a settled draw.
    const still=bigRenderedWithActor3d && (rest.sleep.sleeping || (!rest.quiet && lastBigAnimName==='idle'))
      && !dragState && !bodyRun && !actor3d.grabbing && !actor3d.hands.visible && !tidy.active
      && !speechIsObstructed() && !pendingActor3dRestart;
    if(still && !stillStage.due(now,FPS.active)){
      requestAnimationFrame(renderLoop);
      return;
    }
    if(still){
      stillStage.mark(now,FPS.active);
      // The nest renderer would return its cached frame until this same
      // deadline. Keep input, speech and sleep transitions on their own clocks.
      if(rest.sleep.sleeping && !rest.sleep.roused && paintedStage && actor3d.waitingForNestSample(now)){
        requestAnimationFrame(renderLoop);
        return;
      }
    }else stillStage.reset();
    const painted=drawStage(hideShadow ? -1 : 0);
    updateGrabStage();
    if (painted && (actor3d.grabBounds || actor3d.sleepOffset)) positionUiElements();
    lastWalkDeltaNative = 0;

    requestAnimationFrame(renderLoop);
  };

  requestAnimationFrame(renderLoop);
}

boot().catch((err) => {
  console.error('[renderer] Failed to initialize pet stage:', err);
});
