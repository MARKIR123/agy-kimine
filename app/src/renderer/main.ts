import type { Anchor } from './actor/pickup.js';
import './ui/style.css';
import {
  BRAIN_MODEL,
  STAGE_MINI_GAP,
} from '../shared/config.js';
import type {
  ChatEntry,
  CursorPosition,
  DndState,
  HeartbeatReason,
  MenuState,
  PetWorkArea,
  ProgressView,
  Proposal,
  SessionsPayload,
  SessionView,
  Settings,
  WalkState,
} from '../shared/types.js';
import {
  computeActorAlignment,
  computeActorStagePad,
} from './actor/controller.js';
import { bindHandRecovery, handCursor } from './actor/hands.js';
import { Actor3dRuntime } from './actor/runtime.js';
import { isDrag } from '../main/window-geometry.js';
import { Sfx } from './audio/sfx.js';
import {
  normalizeLandingStrength,
  shouldPlayWalkStep,
  purrLevel,
  shouldPurr,
  triggerSpeechBlips,
  walkFrameFromStride,
  type WalkAnimSample,
} from './audio/triggers.js';
import {
  applyLighting,
  bigLightState,
  COMPILED_RAMPS,
  isLightingActive,
  miniLightState,
  type LightState,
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
import { GazeController, hasGazeAnims } from './stage/gaze.js';
import { classifyPointerDown, RubSession } from './stage/input.js';
import { bigStagePad, layoutMinis } from './stage/layout.js';
import { MiniCatActor, type MiniCatFrame } from './stage/minicat.js';
import { SleepWiring, extent } from './stage/sleep-wiring.js';
import {isDizzyLanding} from './stage/body-physics.js';
import { buildPerformCatalog, executePerform } from './stage/perform.js';
import { PET } from './stage/petting.js';
import { RoamController } from './stage/roam.js';
import { WALK_SPEED } from '../shared/walk.js';
import type { RubSide } from './stage/rub-anims.js';
import { TalkScheduler } from './stage/talk-scheduler.js';
import {
  DEFAULT_TOAST_DURATION_MS,
  PixelToast,
  ProposalBubble,
} from './ui/bubble.js';
import { BrainDebugPanel } from './ui/brain-debug.js';
import { StatusCardView } from './ui/card.js';
import { PixelContextMenu } from './ui/context-menu.js';
import { ChatHistoryPanel } from './ui/history.js';
import { HoverBar, OverflowBadge } from './ui/hoverbar.js';
import { InputBubble } from './ui/input.js';
import { MemoryPanel } from './ui/memory-panel.js';
import {
  placeFloatingRect,
  placeStackedPair,
  placeToastAboveAnchor,
  resolveFloatingPanels,
  type AnchorRect,
  type PlacedRect,
  type StageBounds,
} from './ui/layout.js';
import { QuitPleaBubble } from './ui/quit-plea.js';
import { plainText } from './ui/plain-text.js';
import { SpeechBubble } from './ui/speech.js';
import { SessionTray } from './ui/tray.js';

const spritePack = resolveSpritePack();
const bigAtlas = spritePack.big.atlas;
const bigPngUrl = spritePack.big.imageUrl;
const miniAtlas = spritePack.mini.atlas;
const miniPngUrl = spritePack.mini.imageUrl;
const baseStagePad = bigStagePad(bigAtlas);
const actorAlignment = computeActorAlignment(bigAtlas.nativeSize, bigAtlas.baseline);
let stagePad = baseStagePad;

// Native-pixel space reserved below Big Cat's feet so the hoverbar never shifts the stage.
const HOVER_BAR_SPACE = 18;
const OVERFLOW_BADGE_SPACE = 32;
const AUTO_SHOW_CARD_MS = 5000;
const HOVER_LEAVE_DELAY_MS = 280;
const RECENT_EVENT_LIMIT = 5;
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
  done: '小氖猫完成了任务',
  error: '小氖猫遇到了错误',
  waiting: '小氖猫在等用户',
};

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
  anchor?: Anchor | null;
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

interface MiniClickState {
  pointerId: number;
  hit: string;
  startScreenX: number;
  startScreenY: number;
  moved: boolean;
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

  const [bigImg, miniImg] = await Promise.all([
    loadImage(bigPngUrl),
    loadImage(miniPngUrl),
  ]);
  const bigImageData = extractImageData(bigImg);
  const miniImageData = extractImageData(miniImg);

  const bigPlayer = new SpritePlayer(bigAtlas, bigImg, bigImageData);
  const bigPuppetPlayer = bigAtlas.puppet
    ? new PuppetPlayer(bigAtlas, bigImg, bigImageData)
    : null;
  let activeBigMode: PlaybackMode = 'sprite';
  const savedTemper=await window.pet?.loadTemper?.().catch(()=>null);
  const bootNow = performance.now();
  const bigCat = new BigCatBrain({ now: bootNow, atlas: bigAtlas });
  const gaze = hasGazeAnims(bigAtlas) ? new GazeController(bigAtlas) : null;
  let gazeCursor: CursorPosition | null = null;
  const rest=new SleepWiring(bigCat,window.pet??{},savedTemper,bootNow,Date.now());
  const mood = rest.mood;
  bigCat.setMood(mood.mood, bootNow);

  const talkScheduler = new TalkScheduler({
    random: Math.random,
    minMs: 180_000,
    maxMs: 300_000,
    maxPerHour: 12,
    ignoreLimit: 3,
  });
  talkScheduler.onUserInteraction(bootNow);
  const recentEvents: string[] = [];
  const rememberEvent = (event: string): void => {
    recentEvents.push(event);
    if (recentEvents.length > RECENT_EVENT_LIMIT) recentEvents.shift();
  };
  const noteUserInteraction = (now: number): void => {
    talkScheduler.onUserInteraction(now);
    rest.touch(now);
    if(!rest.quiet)speechBubble.hide();
  };

  const reportBigCat = (kind: ReportKind, now: number): void => {
    roam.interruptRetreat();
    if(rest.quiet)rest.sleep.notice(now);
    else bigCat.report(kind, now);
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
      bigCat.triggerIdleAction(['idle_act_look_back', 'idle_act_sit'], now);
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
      roam.onDragStarted();
      rest.lift(now);
      nestPin=rest.sleep.inNest && workArea && dragState?.anchor ? {
        x:workArea.x,y:workArea.y,startX:dragState.startScreenX,startY:dragState.startScreenY,
      } : undefined;
      if (settings.actor3d && dragState?.anchor) {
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
      rememberEvent('用户把氖猫拖到了新位置');
    }
  };

  const resetBodyDeform = (now: number, cancelDrag = false): void => {
    if(cancelDrag && rest.sleep.held)rest.land(now,false,Date.now());
    if (cancelDrag && dragState) {
      const state = dragState;
      dragState = null;
      releaseCaptureSafe(state.pointerId);
      if (state.dragging) {
        setBigCatDragged(false, now);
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
  let contextMenuAnchorNativeX = 0;
  let contextMenuAnchorContentY = 0;
  let contextMenuOpenSeq = 0;
  let historyOpenSeq = 0;

  const minis: MiniEntry[] = [];
  let allSessions: SessionView[] = [];
  let mainId: string | undefined;
  let mainStatus: SessionView['status'] | undefined;
  let overflowCount = 0;

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let settings: Settings = {
    scale: 2,
    brainModel: BRAIN_MODEL,
    reducedMotion: reducedMotionQuery.matches,
    screenWatch: 'peek',
    lighting: 'time',
    soundVolume: 0.5,
    soundMuted: false,
    actor3d: true,
    screenBlacklist: [],
    meetingApps: [],
  };
  const sfx = new Sfx({ volume: settings.soundVolume, muted: settings.soundMuted });
  const unlockSfx = (): void => {
    sfx.unlock();
    window.removeEventListener('pointerdown', unlockSfx, true);
    window.removeEventListener('keydown', unlockSfx, true);
  };
  window.addEventListener('pointerdown', unlockSfx, true);
  window.addEventListener('keydown', unlockSfx, true);
  window.addEventListener('beforeunload', () => sfx.dispose());

  const syncPurr = (): void => {
    const pet = bigCat.petting;
    sfx.purr(shouldPurr(pet), purrLevel(pet));
  };
  let lastReducedMotion = settings.reducedMotion || reducedMotionQuery.matches;
  let stageRatio = 1;
  let lastStageW = 0;
  let lastStageH = 0;
  let lastStageScale = settings.scale;
  let lastStagePadX = stagePad.x;
  let lastStagePadTop = stagePad.top;
  let stageOffsetY = 0;
  const footOffsetY = (): number =>
    stageOffsetY + (stagePad.top + bigAtlas.baseline + 1) * settings.scale;
  let interactive = false;
  let dragState: DragState | null = null;
  let rubPress: { pointerId: number; screenX: number; screenY: number; x: number; y: number } | null = null;
  let miniClickState: MiniClickState | null = null;
  const rubTarget = {
    rubStart: (now: number, zone: PetZone, side?: RubSide): void => {
      resetBodyDeform(now, true);
      roam.catchUp(now);
      rest.petStart();
      bigCat.rubStart(now, zone, side, rubPoint);
      syncPurr();
      noteUserInteraction(now);
      rememberEvent(`用户摸了氖猫的${PET_ZONE_LABELS[zone]}`);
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
      syncPurr();
      noteUserInteraction(now);
    },
  };
  const rubSession = new RubSession(rubTarget, bigAtlas.petZones);
  let lastLayoutXs: number[] = [];

  // UI state
  let hoverOverBigFeet = false;
  let hoverOverBar = false;
  let hoverBarHideTimer: number | null = null;

  let hoveredMiniId: string | null = null;
  let hoveredCardId: string | null = null;
  let cardHideTimer: number | null = null;
  let pinnedCardId: string | null = null;

  const expandedCardIds = new Set<string>();
  const progressCache = new Map<string, ProgressView | null>();
  const loadingProgressIds = new Set<string>();
  const autoShowUntil = new Map<string, number>();
  const cardViews = new Map<string, StatusCardView>();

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
    for (const entry of minis) {
      entry.player.play(entry.player.current, { restart: true });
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

  const toast = new PixelToast(() => scheduleLayoutSync());

  const closeAllStatusCards = (): void => {
    if (cardHideTimer !== null) {
      window.clearTimeout(cardHideTimer);
      cardHideTimer = null;
    }
    hoveredMiniId = null;
    hoveredCardId = null;
    pinnedCardId = null;
    autoShowUntil.clear();
    for (const view of cardViews.values()) {
      view.element.remove();
    }
    cardViews.clear();
  };

  const inputBubble = new InputBubble({
    onMain: async (id, text) => {
      const now = performance.now();
      noteUserInteraction(now);
      await rest.sendMain(id,text,now);
    },
    onRetry: id => window.pet?.retryMain(id),
    onGoMain: id => window.pet?.goLook(id),
    onSendDirect: async (targetId, body) => {
      noteUserInteraction(performance.now());
      await window.pet?.send(targetId, body);
    },
    onAskBrain: (text) => {
      const now = performance.now();
      noteUserInteraction(now);
      rememberEvent('用户刚和氖猫聊过');
      mood.apply({ kind: 'talked' }, now);
      bigCat.setMood(mood.mood, now);
      window.pet?.askBrain(text);
    },
    onViewBrainStatus: () => openBrainDebug(),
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
        brainDebugPanel.close();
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
          !brainDebugPanel.isOpen &&
          !memoryPanel.isOpen &&
          !quitPlea.isPleading
        ) {
          window.pet?.setFocusable(false);
        }
      }
      bigCat.setListening(open, now);
      syncStatusCards(now);
      refreshHoverBarState();
      scheduleLayoutSync();
    },
    onThinkingChange: (thinking) => {
      bigCat.setThinking(thinking, performance.now());
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });
  inputBubble.element.addEventListener('input', () => bigCat.cancelPerformances());

  const speechBubble = new SpeechBubble({
    onClick: () => {
      talkScheduler.onBubbleClicked(performance.now());
      inputBubble.open();
    },
    onViewBrainStatus: () => openBrainDebug(),
    onIgnored: () => talkScheduler.onBubbleIgnored(),
    onLayoutChange: scheduleLayoutSync,
  });
  const requestSpeech = (reason: HeartbeatReason, interacting: boolean): void => {
    if (rest.quiet || mainId) {
      if (reason === 'summon') inputBubble.open();
      return;
    }
    window.pet?.heartbeat({
      mood: mood.mood,
      moodSummary: mood.summary(),
      events: [...recentEvents],
      interacting,
      reason,
    });
  };

  const proposalBubble = new ProposalBubble({
    onAccept: (id) => {
      window.pet?.acceptProposal(id);
    },
    onReject: (id) => {
      window.pet?.rejectProposal(id);
    },
    onLayoutChange: () => {
      syncStatusCards(performance.now());
      scheduleLayoutSync();
    },
  });

  const sessionTray = new SessionTray({
    onSelectSession: (session) => {
      sessionTray.close();
      pinnedCardId = session.id;
      window.pet?.markRead(session.id);
      syncStatusCards(performance.now());
      scheduleLayoutSync();
    },
    onClose: () => {
      syncStatusCards(performance.now());
      refreshHoverBarState();
      scheduleLayoutSync();
    },
    onLayoutChange: () => {
      if (sessionTray.isOpen) speechBubble.hide();
      scheduleLayoutSync();
    },
  });

  const historyPanel = new ChatHistoryPanel({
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
        brainDebugPanel.close();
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
      syncStatusCards(performance.now());
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });

  const openChatHistory = (): void => {
    const seq = ++historyOpenSeq;
    if (window.pet?.getChatHistory) {
      void window.pet
        .getChatHistory()
        .then((entries) => {
          if (seq !== historyOpenSeq) return;
          historyPanel.open(entries);
        })
        .catch(() => {
          if (seq !== historyOpenSeq) return;
          historyPanel.open([]);
        });
    } else {
      historyPanel.open([]);
    }
  };

  const brainDebugPanel = new BrainDebugPanel({
    getInfo: () => window.pet?.getBrainDebug() ?? Promise.reject(new Error('大脑状态不可用')),
    onRestart: () => window.pet?.restartBrain(),
    copy: (text) => window.pet?.copyBrainLogs(text),
    onOpenLogDir: () => window.pet?.openBrainLogDir(),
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
        memoryPanel.close();
        sessionTray.close();
        devPreviewPanel?.close();
        closeAllStatusCards();
        window.pet?.setFocusable(true);
      } else if (
        !inputBubble.isOpen &&
        !contextMenu.isOpen &&
        !memoryPanel.isOpen &&
        !quitPlea.isPleading
      ) {
        window.pet?.setFocusable(false);
      }
      syncStatusCards(performance.now());
    },
    onLayoutChange: scheduleLayoutSync,
  });

  const openBrainDebug = (confirmRestart = false): void => {
    void brainDebugPanel.open(settings.brainModel, confirmRestart);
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
        brainDebugPanel.close();
        sessionTray.close();
        devPreviewPanel?.close();
        closeAllStatusCards();
        window.pet?.setFocusable(true);
      } else if (
        !inputBubble.isOpen &&
        !contextMenu.isOpen &&
        !brainDebugPanel.isOpen &&
        !quitPlea.isPleading
      ) {
        window.pet?.setFocusable(false);
      }
      syncStatusCards(performance.now());
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });

  const getRightSidePanel = () => {
    if (brainDebugPanel.isOpen) {
      return { element: brainDebugPanel.element, width: 216, height: 156 };
    }
    if (memoryPanel.isOpen) {
      return { element: memoryPanel.element, width: 196, height: 156 };
    }
    if (historyPanel.isOpen) {
      return { element: historyPanel.element, width: 168, height: 136 };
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
        syncStatusCards(performance.now());
      }
      refreshHoverBarState();
    },
    onHideClick: () => {
      hoverBar.setVisible(false);
      quitPlea.cancel();
      speechBubble.hide();
      if (contextMenu.isVisible) {
        contextMenuOpenSeq++;
        contextMenu.close({ immediate: true });
      }
      inputBubble.close();
      sessionTray.close();
      historyOpenSeq++;
      historyPanel.close();
      memoryPanel.close();
      brainDebugPanel.close();
      if (devPreviewPanel?.isOpen) {
        devPreviewPanel.close();
      }
      closeAllStatusCards();
      window.pet?.hide?.();
    },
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
    syncStatusCards(performance.now());
    refreshHoverBarState();
  });

  const contextMenu = new PixelContextMenu({
    onAction: (action) => {
      if (action === 'devPreview') {
        devPreviewPanel?.toggle();
        return;
      }
      if (action === 'debugRoam') {
        const now = performance.now();
        mood.setBoredom(90);
        bigCat.setMood(mood.mood, now);
        bigCat.forceRoamSoon(now);
        return;
      }
      if (action === 'debugTalk') {
        if (!dndActive) {
          requestSpeech('heartbeat', isUserInteracting());
        }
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
      if (action === 'viewBrainStatus' || action === 'debugBrainTerminal' || action === 'restartBrain') {
        openBrainDebug(action === 'restartBrain');
        return;
      }
      if (action === 'quit') {
        quitPlea.requestQuit();
        return;
      }
      if (action === 'hide') {
        quitPlea.cancel();
      }
      window.pet?.menuAction(action);
    },
    onSummonScreen: () => {
      noteUserInteraction(performance.now());
      requestSpeech('summon', isUserInteracting());
    },
    onOpenChange: (open) => {
      const now = performance.now();
      bigCat.setMenuOpen(open, now);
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
        brainDebugPanel.close();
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
        !brainDebugPanel.isOpen &&
        !memoryPanel.isOpen &&
        !quitPlea.isPleading
      ) {
        window.pet?.setFocusable(false);
      }
      syncStatusCards(now);
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  }, { devPreview: import.meta.env.DEV });
  contextMenu.element.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  const quitPlea = new QuitPleaBubble({
    onQuit: () => {
      window.pet?.quitConfirmed();
    },
    onPleaChange: (pleading) => {
      const now = performance.now();
      if (pleading) {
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
        brainDebugPanel.close();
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
        !contextMenu.isOpen &&
        !brainDebugPanel.isOpen &&
        !memoryPanel.isOpen
      ) {
        window.pet?.setFocusable(false);
      }
      syncStatusCards(now);
      refreshHoverBarState();
      syncStageDimensions();
      positionUiElements();
    },
    onLayoutChange: () => scheduleLayoutSync(),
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
    proposalBubble.element,
    historyPanel.element,
    memoryPanel.element,
    brainDebugPanel.element,
    toast.element,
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
          syncStatusCards(performance.now());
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
    const hasUnread = allSessions.some(s =>
      (!mainId || s.id === mainId || s.parentId === mainId) &&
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

  const toggleCardProgress = async (sessionId: string): Promise<ProgressView | null> => {
    if (expandedCardIds.has(sessionId)) {
      expandedCardIds.delete(sessionId);
      syncStatusCards(performance.now());
      scheduleLayoutSync();
      return progressCache.get(sessionId) ?? null;
    }

    pinnedCardId = sessionId;
    expandedCardIds.add(sessionId);
    loadingProgressIds.add(sessionId);
    syncStatusCards(performance.now());
    scheduleLayoutSync();

    try {
      const progress = window.pet?.readProgress
        ? await window.pet.readProgress(sessionId)
        : null;
      progressCache.set(sessionId, progress);
      return progress;
    } catch {
      progressCache.set(sessionId, null);
      return null;
    } finally {
      loadingProgressIds.delete(sessionId);
      syncStatusCards(performance.now());
      scheduleLayoutSync();
    }
  };

  const syncStatusCards = (now: number): void => {
    const activeIds = new Set<string>();
    const sessionById = new Map<string, { session: SessionView; slotIndex: number }>();

    for (let i = 0; i < allSessions.length; i++) {
      const s = allSessions[i];
      sessionById.set(s.id, { session: s, slotIndex: i + 1 });
    }
    for (let i = 0; i < minis.length; i++) {
      const entry = minis[i];
      if (!sessionById.has(entry.id)) {
        sessionById.set(entry.id, { session: entry.view, slotIndex: i + 1 });
      }
    }

    // Expire elapsed auto-show timers
    for (const [id, until] of autoShowUntil.entries()) {
      if (now >= until) {
        autoShowUntil.delete(id);
      }
    }

    if (pinnedCardId && !sessionById.has(pinnedCardId)) {
      pinnedCardId = null;
    }

    // Pick a single focused candidate status card, then apply global floating-panel exclusivity.
    // Priority: hovered mini/card > pinned card > pending permission > most recently triggered auto-show.
    let candidateCardId: string | null = null;
    if (hoveredMiniId && sessionById.has(hoveredMiniId)) {
      candidateCardId = hoveredMiniId;
    } else if (hoveredCardId && sessionById.has(hoveredCardId)) {
      candidateCardId = hoveredCardId;
    } else if (pinnedCardId && sessionById.has(pinnedCardId)) {
      candidateCardId = pinnedCardId;
    } else {
      for (const [id, info] of sessionById.entries()) {
        if (info.session.permission && (!mainId || info.session.parentId === mainId)) {
          candidateCardId = id;
          break;
        }
      }
      if (!candidateCardId) {
        let latestUntil = 0;
        for (const [id, until] of autoShowUntil.entries()) {
          if (until > now && until > latestUntil && sessionById.has(id)) {
            latestUntil = until;
            candidateCardId = id;
          }
        }
      }
    }

    const visibility = resolveFloatingPanels({
      inputOpen: inputBubble.isOpen,
      trayOpen: sessionTray.isOpen,
      hasProposals: proposalBubble.hasProposals,
      candidateCardId,
      contextMenuOpen:
        contextMenu.isOpen ||
        brainDebugPanel.isOpen ||
        memoryPanel.isOpen ||
        quitPlea.isVisible,
    });

    proposalBubble.setDisplayAllowed(visibility.showProposal);

    if (visibility.activeCardId) {
      activeIds.add(visibility.activeCardId);
    }

    let changed = false;

    // Remove hidden cards
    for (const [id, view] of cardViews.entries()) {
      if (!activeIds.has(id)) {
        view.element.remove();
        cardViews.delete(id);
        changed = true;
      }
    }

    // Add or update visible cards
    for (const id of activeIds) {
      const info = sessionById.get(id);
      if (!info) continue;
      const renderOpts = {
        session: info.session,
        slotIndex: info.slotIndex,
        expanded: expandedCardIds.has(id),
        progress: progressCache.get(id) ?? null,
        loadingProgress: loadingProgressIds.has(id),
        pinnableClose: pinnedCardId === id || expandedCardIds.has(id),
      };

      const existing = cardViews.get(id);
      if (existing) {
        existing.update(renderOpts);
      } else {
        const card = new StatusCardView(renderOpts, {
          onReply: (_session, slotIndex) => {
            inputBubble.open(mainId ? undefined : `@${slotIndex}号 `);
          },
          onApprove: (session, optionId) => {
            window.pet?.answerPermission(session.id, optionId);
          },
          onReject: (session) => {
            window.pet?.answerPermission(session.id, null);
          },
          onGoLook: (session, copiesId) => {
            window.pet?.goLook(session.id);
            if (copiesId) {
              if (!session.permission) {
                if (pinnedCardId === session.id) pinnedCardId = null;
                if (hoveredCardId === session.id) hoveredCardId = null;
                if (hoveredMiniId === session.id) hoveredMiniId = null;
                autoShowUntil.delete(session.id);
                syncStatusCards(performance.now());
              }
              toast.show('已复制对话 ID', {
                anchorSessionId: session.id,
                durationMs: DEFAULT_TOAST_DURATION_MS,
              });
            }
          },
          onReadProgress: (sessionId) => toggleCardProgress(sessionId),
          onMarkRead: (sessionId) => {
            window.pet?.markRead(sessionId);
          },
          onClose: (sessionId) => {
            if (pinnedCardId === sessionId) pinnedCardId = null;
            expandedCardIds.delete(sessionId);
            autoShowUntil.delete(sessionId);
            if (hoveredCardId === sessionId) hoveredCardId = null;
            syncStatusCards(performance.now());
            scheduleLayoutSync();
          },
          onHoverChange: (sessionId, hovered) => {
            if (hovered) {
              if (cardHideTimer !== null) {
                window.clearTimeout(cardHideTimer);
                cardHideTimer = null;
              }
              hoveredCardId = sessionId;
            } else if (hoveredCardId === sessionId) {
              if (cardHideTimer !== null) {
                window.clearTimeout(cardHideTimer);
              }
              cardHideTimer = window.setTimeout(() => {
                cardHideTimer = null;
                if (hoveredCardId === sessionId) {
                  hoveredCardId = null;
                  syncStatusCards(performance.now());
                  scheduleLayoutSync();
                }
              }, HOVER_LEAVE_DELAY_MS);
            }
          },
          onLayoutChange: () => scheduleLayoutSync(),
        });
        cardViews.set(id, card);
        uiRoot.appendChild(card.element);
        changed = true;
      }
    }

    if (changed) {
      scheduleLayoutSync();
    }
  };

  const computeRequiredUiSpace = (): {
    topPadNative: number;
    minTotalWidthNative: number;
    rightPadNative: number;
  } => {
    const scale = settings.scale;
    let topPadNative = 0;
    let minTotalWidthNative = 0;
    let rightPadNative = overflowCount > 0 ? OVERFLOW_BADGE_SPACE : 0;

    const measureTopFromBig = (el: HTMLElement, minNativeH: number, minNativeW: number): number => {
      const measuredH = el.offsetHeight > 0 ? Math.ceil(el.offsetHeight / scale) : minNativeH;
      const measuredW = el.offsetWidth > 0 ? Math.ceil(el.offsetWidth / scale) : minNativeW;
      minTotalWidthNative = Math.max(minTotalWidthNative, measuredW + stagePad.x * 2);
      return Math.max(minNativeH, measuredH) + 10;
    };

    // Big Cat's quit plea, chat, speech and proposal bubbles share the space above her head.
    let bigStackTop = 0;
    if (quitPlea.isVisible) {
      bigStackTop += measureTopFromBig(quitPlea.element, 42, 136);
    } else if (inputBubble.isOpen) {
      bigStackTop += measureTopFromBig(inputBubble.element, 66, 174);
    } else if (speechBubble.isVisible) {
      bigStackTop += measureTopFromBig(speechBubble.element, 22, 128);
    }
    if (proposalBubble.isVisible) {
      bigStackTop += measureTopFromBig(proposalBubble.element, 64, 170);
    }
    if (bigStackTop > 0) {
      bigStackTop += 6; // breathing room at top edge
    }
    topPadNative = Math.max(topPadNative, bigStackTop);

    // Session Tray above Big Cat
    if (sessionTray.isOpen) {
      topPadNative = Math.max(
        topPadNative,
        measureTopFromBig(sessionTray.element, 96, 170) + 4,
      );
    }

    // Dev animation preview panel above Big Cat (dev mode only)
    if (devPreviewPanel?.isOpen) {
      topPadNative = Math.max(
        topPadNative,
        measureTopFromBig(devPreviewPanel.element, 128, 170) + 4,
      );
    }

    // Pixel Context Menu (expand stage temporarily so menu + submenu fit cleanly; restores on close)
    if (contextMenu.isVisible) {
      const { main, maxSubmenu } = contextMenu.measureSizes(scale);
      const mainNativeW = Math.ceil(main.width / scale);
      const mainNativeH = Math.ceil(main.height / scale);
      const subNativeW = Math.ceil(maxSubmenu.width / scale);
      const subNativeH = Math.ceil(maxSubmenu.height / scale);
      const marginNative = 4;
      const minBothW = mainNativeW + subNativeW + marginNative * 3;
      const desiredRightW =
        Math.ceil(contextMenuAnchorNativeX) + mainNativeW + subNativeW + marginNative * 2;
      const catsSpanNativeW =
        lastLayoutXs.length > 0
          ? lastLayoutXs[lastLayoutXs.length - 1] + miniAtlas.nativeSize.w + stagePad.x * 2
          : bigAtlas.nativeSize.w + stagePad.x * 2;
      // The menu opens beside the clicked cat, so always leave room to its right.
      const menuTargetW = Math.max(minBothW, desiredRightW, catsSpanNativeW);
      minTotalWidthNative = Math.max(minTotalWidthNative, menuTargetW);

      const neededMenuH = Math.max(mainNativeH, subNativeH) + marginNative * 2;
      const baseStageH =
        Math.max(
          bigAtlas.nativeSize.h,
          bigAtlas.baseline - miniAtlas.baseline + miniAtlas.nativeSize.h,
        ) +
        stagePad.top +
        stagePad.bottom +
        HOVER_BAR_SPACE;
      if (neededMenuH > baseStageH) {
        topPadNative = Math.max(topPadNative, neededMenuH - baseStageH);
      }
    }

    const rightPanel = getRightSidePanel();
    if (rightPanel) {
      const marginNative = 4;
      const panelNativeW = Math.ceil(rightPanel.element.offsetWidth / scale) || rightPanel.width;
      const panelNativeH = Math.ceil(rightPanel.element.offsetHeight / scale) || rightPanel.height;
      const panelAnchorNativeX = stagePad.x + bigAtlas.nativeSize.w + 3;
      minTotalWidthNative = Math.max(
        minTotalWidthNative,
        panelAnchorNativeX + panelNativeW + marginNative,
      );

      const neededPanelH = panelNativeH + marginNative * 2;
      const baseStageH =
        Math.max(
          bigAtlas.nativeSize.h,
          bigAtlas.baseline - miniAtlas.baseline + miniAtlas.nativeSize.h,
        ) +
        stagePad.top +
        stagePad.bottom +
        HOVER_BAR_SPACE;
      if (neededPanelH > baseStageH) {
        topPadNative = Math.max(topPadNative, neededPanelH - baseStageH);
      }
    }

    // Status Cards above Mini Cats (only visible when input/tray/proposal are closed)
    const miniHeadOffsetFromBigTop = bigAtlas.baseline - miniAtlas.baseline;
    for (const [id, card] of cardViews.entries()) {
      const measuredH = card.element.offsetHeight > 0 ? Math.ceil(card.element.offsetHeight / scale) : 76;
      const measuredW = card.element.offsetWidth > 0 ? Math.ceil(card.element.offsetWidth / scale) : 150;
      const neededAboveBigTop = Math.max(0, measuredH + 14 - miniHeadOffsetFromBigTop);
      topPadNative = Math.max(topPadNative, neededAboveBigTop);

      const miniIdx = minis.findIndex((m) => m.id === id);
      if (miniIdx >= 0) {
        const baseX = lastLayoutXs[miniIdx] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
        const centerNativeX = stagePad.x + baseX + miniAtlas.nativeSize.w / 2;
        const cardRightEdge = centerNativeX + measuredW / 2 + 6;
        minTotalWidthNative = Math.max(minTotalWidthNative, Math.ceil(cardRightEdge));
      } else {
        minTotalWidthNative = Math.max(minTotalWidthNative, measuredW + stagePad.x * 2);
      }
    }

    if (toast.isVisible) {
      const toastH = toast.element.offsetHeight > 0 ? Math.ceil(toast.element.offsetHeight / scale) : 20;
      const toastW = toast.element.offsetWidth > 0 ? Math.ceil(toast.element.offsetWidth / scale) : 108;
      const anchorId = toast.anchorSessionId;
      const anchorCard = anchorId ? cardViews.get(anchorId) : undefined;
      if (anchorCard) {
        const cardH = anchorCard.element.offsetHeight > 0 ? Math.ceil(anchorCard.element.offsetHeight / scale) : 76;
        const neededAboveBigTop = Math.max(0, cardH + toastH + 22 - miniHeadOffsetFromBigTop);
        topPadNative = Math.max(topPadNative, neededAboveBigTop);
      } else {
        const neededAboveBigTop = Math.max(0, toastH + 12 - miniHeadOffsetFromBigTop);
        topPadNative = Math.max(topPadNative, neededAboveBigTop);
      }
      const miniIdx = anchorId ? minis.findIndex((m) => m.id === anchorId) : -1;
      if (miniIdx >= 0) {
        const baseX = lastLayoutXs[miniIdx] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
        const centerNativeX = stagePad.x + baseX + miniAtlas.nativeSize.w / 2;
        minTotalWidthNative = Math.max(
          minTotalWidthNative,
          Math.ceil(centerNativeX + toastW / 2 + 6),
        );
      } else {
        minTotalWidthNative = Math.max(minTotalWidthNative, toastW + stagePad.x * 2);
      }
    }

    return { topPadNative, minTotalWidthNative, rightPadNative };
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

  let miniMinX = 0;
  let miniMinY = 0;
  let miniMaxX = miniAtlas.nativeSize.w;
  let miniMaxY = miniAtlas.nativeSize.h;
  for (const frame of Object.values(miniAtlas.frames)) {
    const ox = frame.ox ?? 0;
    const oy = frame.oy ?? 0;
    miniMinX = Math.min(miniMinX, ox);
    miniMinY = Math.min(miniMinY, oy);
    miniMaxX = Math.max(miniMaxX, ox + frame.w);
    miniMaxY = Math.max(miniMaxY, oy + frame.h);
  }
  const miniPadX = -miniMinX;
  const miniPadY = -miniMinY;
  const nativeMiniCanvas = document.createElement('canvas');
  nativeMiniCanvas.width = miniMaxX - miniMinX;
  nativeMiniCanvas.height = miniMaxY - miniMinY;
  const nativeMiniCtx = nativeMiniCanvas.getContext('2d', { willReadFrequently: true });
  const miniLightOut = new Uint8ClampedArray(nativeMiniCanvas.width * nativeMiniCanvas.height * 4);

  const actor3d = new Actor3dRuntime();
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
  function updateGrabStage() {
    const normal=computeActorStagePad(baseStagePad,bigAtlas.nativeSize,bigAtlas.baseline,settings.actor3d);
    const grab=settings.actor3d && (actor3d.grabbing || actor3d.hands.visible);
    const inNest=settings.actor3d && actor3d.canNest && rest.sleep.inNest;
    const entering=inNest && rest.sleep.phase==='nesting' && !rest.sleep.compact && !isReducedMotion();
    const left=normal.x+actorAlignment.offsetX+64;
    const right=normal.x+bigAtlas.nativeSize.w-actorAlignment.offsetX-64;
    // Reserve the moving basket once, never a permanent screen-wide surface.
    const available=workArea ? (workArea.workArea.x+workArea.workArea.width-workArea.x)/settings.scale-left : extent.edge;
    const basket=entering?Math.min(extent.edge,Math.ceil(available)):112;
    // Leave enough room for the old bed during a long drag. Grow in blocks
    // so that a one-pixel mouse move doesn't reallocate the canvas.
    const dx=grab && inNest && nestPin && workArea ? (workArea.x-nestPin.x)/settings.scale : 0;
    const dy=grab && inNest && nestPin && workArea ? (workArea.y-nestPin.y)/settings.scale : 0;
    const reserve=(distance:number,base:number)=>Math.max(base,Math.ceil(distance/64)*64);
    const x=grab?reserve(dx,144):inNest?Math.max(0,(entering?extent.left:112)-left):0;
    const extra=grab?reserve(-dx,144):inNest?Math.max(0,basket-right):0;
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

  const drawBigCat = (x: number, y: number, scale: number, light: LightState): void => {
    if (settings.actor3d && actor3d.isReady && (!rest.quiet || actor3d.canNest)) {
      const drawn3d = actor3d.draw({
        ctx,
        x,
        y,
        scale,
        alignment: actorAlignment,
        sleep:devPreviewAnim===null?rest.visual(actor3d.canNest):undefined,
        interacting: isUserInteracting() || !!dragState || speechBubble.isVisible || proposalBubble.isVisible,
        pet: devPreviewAnim===null && bigCat.petting.phase!=='idle' ? bigCat.petting : undefined,
        restSide: devPreviewAnim===null ? roam.restSide : 0,
        grabPoint: dragState ? {
          x:dragState.lastScreenX/scale,y:dragState.lastScreenY/scale,
        } : nestPin && workArea && rest.sleep.inNest ? {
          x:(nestPin.startX+workArea.x-nestPin.x)/scale,
          y:(nestPin.startY+workArea.y-nestPin.y)/scale,
        } : undefined,
        bodyDeform,
        now: lastRenderNow,
        anim: lastBigAnimName,
        reducedMotion: isReducedMotion(),
        cursor: gazeCursor,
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
      });
      pendingActor3dRestart = false;
      handCursor(canvas,drawn3d && actor3d.hands.hidesPointer);
      if (drawn3d) {
        bigRenderedWithActor3d = true;
        canvas.dataset.bigMode = 'actor3d';
        return;
      }
    } else {
      pendingActor3dRestart = false;
    }
    bigRenderedWithActor3d = false;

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

  const drawStage = (heightAboveGround = 0): void => {
    if (document.hidden) return;
    const scale = settings.scale;
    const hour = new Date().getHours();
    const bigLight = bigLightState(settings.lighting, hour, gazeCursor, bigLightPad);
    const miniLight = miniLightState(settings.lighting, hour);
    const miniLit = isLightingActive(miniLight) && nativeMiniCtx !== null;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;

    const bigDrawX = Math.round(stagePad.x * scale);
    const bigDrawY = Math.round(stageOffsetY + stagePad.top * scale);
    const groundY = stagePad.top + bigAtlas.baseline;
    const effectiveShadowHeight =
      heightAboveGround >= 0 && settings.actor3d && bigRenderedWithActor3d
        ? heightAboveGround + actor3d.shadowHeightDots
        : heightAboveGround;
    if (!(settings.actor3d && actor3d.canNest && rest.sleep.inNest) && !actor3d.grabbing && effectiveShadowHeight >= 0) drawShadow(
      ctx,
      bigDrawX + (bigAtlas.nativeSize.w * scale) / 2,
      Math.round(stageOffsetY + groundY * scale),
      scale,
      shadowRect(bigAtlas.nativeSize.w, effectiveShadowHeight),
    );
    // A partly visible basket must not spill into the neighbouring display.
    const clip=rest.sleep.inNest && workArea && !rest.sleep.held ? workArea : null;
    if(clip){
      ctx.save();
      ctx.beginPath();
      ctx.rect(clip.workArea.x-clip.x+margin.x*scale,0,clip.workArea.width,lastStageH);
      ctx.clip();
    }
    drawBigCat(bigDrawX, bigDrawY, scale, bigLight);
    if(clip)ctx.restore();
    // On startup let the atlas draw first, including when 3D was saved on.
    if (settings.actor3d && actor3d.state === 'idle') actor3d.ensureLoaded();

    const miniDrawY = Math.round(stageOffsetY + (groundY - miniAtlas.baseline) * scale);
    const miniW = nativeMiniCanvas.width;
    const miniH = nativeMiniCanvas.height;
    for (let i = 0; i < minis.length; i++) {
      const entry = minis[i];
      const baseX = lastLayoutXs[i] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
      const miniDrawX = Math.round((stagePad.x + baseX + entry.frame.dx) * scale);
      if (miniLit && nativeMiniCtx) {
        nativeMiniCtx.clearRect(0, 0, miniW, miniH);
        entry.player.draw(nativeMiniCtx, miniPadX, miniPadY, 1);
        const imgData = nativeMiniCtx.getImageData(0, 0, miniW, miniH);
        applyLighting(imgData.data, miniW, miniH, miniLightOut, miniLight, COMPILED_RAMPS);
        imgData.data.set(miniLightOut);
        nativeMiniCtx.putImageData(imgData, 0, 0);
        ctx.drawImage(
          nativeMiniCanvas,
          0, 0, miniW, miniH,
          miniDrawX - miniPadX * scale,
          miniDrawY - miniPadY * scale,
          miniW * scale,
          miniH * scale,
        );
      } else {
        entry.player.draw(ctx, miniDrawX, miniDrawY, scale);
      }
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

    const { topPadNative, minTotalWidthNative, rightPadNative } =
      computeRequiredUiSpace();

    const baseNativeW = layout.width + (stagePad.x-margin.x) * 2 + rightPadNative;
    const nativeW = Math.max(baseNativeW, minTotalWidthNative)+margin.x+margin.right;
    const stageCatsH = Math.max(
      bigAtlas.nativeSize.h,
      bigAtlas.baseline - miniAtlas.baseline + miniAtlas.nativeSize.h,
    );
    const nativeH =
      topPadNative +
      stageCatsH +
      stagePad.top +
      stagePad.bottom +
      HOVER_BAR_SPACE;

    const scale = settings.scale;
    const nextOffsetY = Math.round(topPadNative * scale);
    const geometryChanged =
      nextOffsetY !== stageOffsetY ||
      scale !== lastStageScale ||
      stagePad.x !== lastStagePadX ||
      stagePad.top !== lastStagePadTop;
    stageOffsetY = nextOffsetY;
    lastStageScale = scale;
    lastStagePadX = stagePad.x;
    lastStagePadTop = stagePad.top;

    const pixelW = Math.max(1, Math.ceil(nativeW * scale));
    const pixelH = Math.max(1, Math.ceil(nativeH * scale));

    const ratio=window.devicePixelRatio||1;
    const sizeChanged = pixelW !== lastStageW || pixelH !== lastStageH || ratio!==stageRatio;
    if (sizeChanged) {
      lastStageW = pixelW;
      lastStageH = pixelH;
      stageRatio = ratio;
      canvas.width = Math.round(pixelW*ratio);
      canvas.height = Math.round(pixelH*ratio);
      ctx.setTransform(ratio,0,0,ratio,0,0);
      canvas.style.width = `${pixelW}px`;
      canvas.style.height = `${pixelH}px`;
      uiRoot.style.width = `${pixelW}px`;
      uiRoot.style.height = `${pixelH}px`;
      drawStage();
    }
    if (sizeChanged || geometryChanged) {
      window.pet?.setStageSize(pixelW, pixelH, {
        scale,
        grabInset: grabStage ? { x:margin.x*scale,right:margin.right*scale,y:margin.y*scale } : undefined,
        pad: { x: stagePad.x, top: stagePad.top + stageOffsetY / scale },
        centerOffsetX: (stagePad.x + bigAtlas.nativeSize.w / 2) * scale,
        footOffsetY: footOffsetY(),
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

  const applyWorkArea = (state: PetWorkArea): void => {
    if(state.width!==lastStageW-(margin.x+margin.right)*settings.scale ||
      state.footOffsetY!==footOffsetY()-margin.y*settings.scale)return;
    workArea = state;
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
      const dropped = (actor3d.released || rest.sleep.held) && !frame.airborne;
      if(dropped)rest.land(now,isDizzyLanding(frame.landedSpeed),Date.now());
      bigCat.setBodyMotion(frame.airborne,frame.landedSpeed !== undefined || dropped,now,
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
      ? workArea.workArea.y + workArea.workArea.height - workArea.y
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

  const getMiniAnchorRect = (miniIdx: number): AnchorRect => {
    const scale = settings.scale;
    const entry = minis[miniIdx];
    const baseX = lastLayoutXs[miniIdx] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
    const miniX = (stagePad.x + baseX + entry.frame.dx) * scale;
    const miniY =
      stageOffsetY +
      (stagePad.top + bigAtlas.baseline - miniAtlas.baseline) * scale;
    return {
      x: miniX,
      y: miniY,
      width: miniAtlas.nativeSize.w * scale,
      height: miniAtlas.nativeSize.h * scale,
    };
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

    // 2. "+N" overflow badge beside last Mini Cat
    if (overflowCount > 0 && minis.length > 0) {
      const lastIdx = minis.length - 1;
      const lastAnchor = getMiniAnchorRect(lastIdx);
      const badgeX = lastAnchor.x + lastAnchor.width + 3 * scale;
      const badgeY = lastAnchor.y + Math.round(lastAnchor.height * 0.48);
      overflowBadge.element.style.left = `${Math.round(badgeX)}px`;
      overflowBadge.element.style.top = `${Math.round(badgeY)}px`;
    }

    // 3. Quit plea, chat or speech above Big Cat, paired with a pending proposal when present.
    const primaryBubble = quitPlea.isVisible ? quitPlea.element
      : inputBubble.isOpen ? inputBubble.element
      : speechBubble.isVisible ? speechBubble.element : null;
    const primarySize = primaryBubble ? {
      width: primaryBubble.offsetWidth || (quitPlea.isVisible ? 136 : inputBubble.isOpen ? 168 : 128) * scale,
      height: primaryBubble.offsetHeight || (quitPlea.isVisible ? 42 : inputBubble.isOpen ? 66 : 22) * scale,
    } : null;
    const proposalSize = {
      width: proposalBubble.element.offsetWidth || 164 * scale,
      height: proposalBubble.element.offsetHeight || 64 * scale,
    };
    if (primaryBubble && primarySize && proposalBubble.isVisible) {
      const { primary, secondary } = placeStackedPair(
        bigAnchor,
        primarySize,
        proposalSize,
        bounds,
        gap,
      );
      applyPlacedRect(primaryBubble, primary);
      applyPlacedRect(proposalBubble.element, secondary);
    } else if (primaryBubble && primarySize) {
      applyPlacedRect(
        primaryBubble,
        placeFloatingRect(bigAnchor, primarySize, bounds, gap, 'top'),
      );
    } else if (proposalBubble.isVisible) {
      applyPlacedRect(
        proposalBubble.element,
        placeFloatingRect(bigAnchor, proposalSize, bounds, gap, 'top'),
      );
    }

    // 4. Session Tray above Big Cat (auto-flips/shifts if constrained)
    if (sessionTray.isOpen) {
      const traySize = {
        width: sessionTray.element.offsetWidth || 164 * scale,
        height: sessionTray.element.offsetHeight || 96 * scale,
      };
      applyPlacedRect(
        sessionTray.element,
        placeFloatingRect(bigAnchor, traySize, bounds, gap, 'top'),
      );
    }

    // 4b. Dev animation preview panel above Big Cat (dev mode only)
    if (devPreviewPanel?.isOpen) {
      const previewSize = {
        width: devPreviewPanel.element.offsetWidth || 166 * scale,
        height: devPreviewPanel.element.offsetHeight || 128 * scale,
      };
      applyPlacedRect(
        devPreviewPanel.element,
        placeFloatingRect(bigAnchor, previewSize, bounds, gap, 'top'),
      );
    }

    // 5. Active Status Card anchored cleanly above its Mini Cat
    const placedCards = new Map<string, PlacedRect>();
    for (const [id, card] of cardViews.entries()) {
      const miniIdx = minis.findIndex((m) => m.id === id);
      const cardSize = {
        width: card.element.offsetWidth || 144 * scale,
        height: card.element.offsetHeight || 76 * scale,
      };
      const anchor = miniIdx >= 0 ? getMiniAnchorRect(miniIdx) : bigAnchor;
      const placed = placeFloatingRect(anchor, cardSize, bounds, gap, 'top');
      placedCards.set(id, placed);
      applyPlacedRect(card.element, placed);
    }

    // 6. Pixel Toast anchored directly above the clicked Mini Cat's head
    if (toast.isVisible) {
      const toastSize = {
        width: toast.element.offsetWidth || 100 * scale,
        height: toast.element.offsetHeight || 18 * scale,
      };
      const anchorId = toast.anchorSessionId;
      const miniIdx = anchorId ? minis.findIndex((m) => m.id === anchorId) : -1;
      const anchor = miniIdx >= 0 ? getMiniAnchorRect(miniIdx) : bigAnchor;
      const avoidRect = anchorId ? (placedCards.get(anchorId) ?? null) : null;
      const placed = placeToastAboveAnchor(
        anchor,
        toastSize,
        bounds,
        4 * scale,
        avoidRect,
      );
      applyPlacedRect(toast.element, placed);
    }

    // 7. Pixel Context Menu anchored at right-click pointer (with edge flip/clamp)
    if (contextMenu.isVisible) {
      const pointer = {
        x: Math.round(contextMenuAnchorNativeX * scale),
        y: Math.round(stageOffsetY + contextMenuAnchorContentY * scale),
      };
      const menuBounds: StageBounds = {
        width: lastStageW,
        height: lastStageH,
        margin: 4 * scale,
      };
      contextMenu.updateLayout(pointer, menuBounds, scale);
    }

    // History and brain status share the anchor beside Big Cat's right edge.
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
    const prevActor3d = settings.actor3d;
    settings = next;
    stagePad = computeActorStagePad(
      baseStagePad,
      bigAtlas.nativeSize,
      bigAtlas.baseline,
      Boolean(next.actor3d),
    );
    if (next.actor3d) {
      if (grabStage) stagePad = { x:stagePad.x+margin.x, top:stagePad.top+margin.y,
        bottom:stagePad.bottom+margin.y };
    } else if (prevActor3d) {
      interruptHands();
      cancelActiveRub(performance.now());
      bigCat.petting.cancel(performance.now());
      roam.interruptRetreat();
      actor3d.dispose();
      nestPin=undefined;
      grabStage = false;
      margin={x:0,right:0,y:0};
      rest.land(performance.now(),false,Date.now());
      bigRenderedWithActor3d = false;
    }
    sfx.setVolume(next.soundVolume);
    sfx.setMuted(next.soundMuted);
    brainDebugPanel.setModel(next.brainModel);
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
    if (mainId !== bound) {
      rest.stopTalking(now);
      mainId = bound;
      mainStatus = undefined;
      speechBubble.hide();
      closeAllStatusCards();
      bigCat.setThinking(false, now);
    }
    inputBubble.setMain(payload.main);
    if (mainId && payload.aggregate !== mainStatus) {
      mainStatus = payload.aggregate;
      bigCat.setThinking(mainStatus === 'thinking' || mainStatus === 'working', now);
      if(rest.quiet)rest.sleep.notice(now);
      if (mainStatus === 'waiting' || mainStatus === 'maybe-waiting') reportBigCat('waiting', now);
      if (mainStatus === 'done' || mainStatus === 'error') reportBigCat(mainStatus, now);
    }
    overflowCount = payload.overflow;
    allSessions = payload.all && payload.all.length > 0 ? payload.all : payload.shown;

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
          if (!mainId) reportBigCat('waiting', now);
          autoShowUntil.set(view.id, now + AUTO_SHOW_CARD_MS);
        } else if (
          (view.status === 'done' && prevStatus !== 'done') ||
          (view.status === 'error' && prevStatus !== 'error')
        ) {
          autoShowUntil.set(view.id, now + AUTO_SHOW_CARD_MS);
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
          if (!mainId) reportBigCat('waiting', now);
          autoShowUntil.set(view.id, now + AUTO_SHOW_CARD_MS);
        } else if (view.status === 'done') {
          if (!mainId) reportBigCat('done', now);
          autoShowUntil.set(view.id, now + AUTO_SHOW_CARD_MS);
        } else if (view.status === 'error') {
          if (!mainId) reportBigCat('error', now);
          autoShowUntil.set(view.id, now + AUTO_SHOW_CARD_MS);
        }
      }
    }

    overflowBadge.setCount(overflowCount);
    sessionTray.setSessions(allSessions);
    inputBubble.setSessions(allSessions);
    proposalBubble.setSessions(allSessions);
    refreshHoverBarState();
    syncStatusCards(now);
    syncStageDimensions();
    positionUiElements();
  };

  const isOverBigCat = (x: number, y: number): boolean => {
    if (settings.actor3d && bigRenderedWithActor3d) {
      if(rest.sleep.inNest && workArea && !rest.sleep.held){
        const screenX=workArea.x+(stagePad.x-margin.x+x)*settings.scale;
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
    const nx = clientX / scale;
    const ny = (clientY - stageOffsetY) / scale;

    if (isOverBigCat(nx - stagePad.x, ny - stagePad.top)) {
      return 'big';
    }

    const groundY = stagePad.top + bigAtlas.baseline;
    const miniY = groundY - miniAtlas.baseline;
    for (let i = minis.length - 1; i >= 0; i--) {
      const entry = minis[i];
      const baseX = lastLayoutXs[i] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
      const miniX = stagePad.x + baseX + entry.frame.dx;
      if (entry.player.alphaAt(nx - miniX, ny - miniY) > 0) {
        return entry.id;
      }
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

  const updateHoveredMini = (nextMiniId: string | null): void => {
    if (nextMiniId === hoveredMiniId) return;
    if (nextMiniId !== null) {
      if (cardHideTimer !== null) {
        window.clearTimeout(cardHideTimer);
        cardHideTimer = null;
      }
      hoveredMiniId = nextMiniId;
      syncStatusCards(performance.now());
      positionUiElements();
    } else {
      if (cardHideTimer !== null) {
        window.clearTimeout(cardHideTimer);
      }
      cardHideTimer = window.setTimeout(() => {
        cardHideTimer = null;
        hoveredMiniId = null;
        syncStatusCards(performance.now());
        scheduleLayoutSync();
      }, HOVER_LEAVE_DELAY_MS);
    }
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
      bodyRun?.physics.reset();
      bodyRun = null;
      bodyDeform = { ...ZERO_DEFORM };
      setBigCatDragged(false, now);
      handCursor(canvas,false);
      const shift = actor3d.releaseGrab(now);
      const pet = window.pet;
      if (shift) pet?.moveBy(shift.x*settings.scale,shift.y*settings.scale);
      if (pet) {
        pendingDrop = state;
        const { vx, vy } = dragReleaseVelocity([
          ...state.samples,
          { x: event.screenX, y: event.screenY, at: now },
        ]);
        const canThrow = allowThrow && !dndActive;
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
        setBigCatDragged(true, now, dragState.pivot);
      }
      if (dragState.dragging) {
        const stepDx = e.screenX - dragState.lastScreenX;
        const stepDy = e.screenY - dragState.lastScreenY;
        dragState.lastScreenX = e.screenX;
        dragState.lastScreenY = e.screenY;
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
        rest.move(e.screenX-rubPress.screenX,e.screenY-rubPress.screenY,performance.now(),
          bigRenderedWithActor3d?actor3d.capture(toBigNative(e.clientX,e.clientY),actorAlignment)?.kind:undefined);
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

    if (miniClickState && miniClickState.pointerId === e.pointerId) {
      if (
        !miniClickState.moved &&
        isDrag(
          e.screenX - miniClickState.startScreenX,
          e.screenY - miniClickState.startScreenY,
        )
      ) {
        miniClickState.moved = true;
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
    setInteractive(hit !== null);

    if (contextMenu.isOpen) {
      return;
    }

    hoverOverBigFeet = (!rest.sleep.inNest || hit==='big') && isInBigFeetZone(e.clientX, e.clientY);
    updateHoverBarVisibility();

    if (hit && hit !== 'big') {
      updateHoveredMini(hit);
    } else {
      updateHoveredMini(null);
    }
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

  canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    const hit = hitTest(e.clientX, e.clientY);
    const action = classifyPointerDown(e.button, e.altKey, hit);
    if (!action || !hit) return;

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
      miniClickState = null;
      dragState = {
        pointerId: e.pointerId,
        button: e.button,
        hit,
        anchor: hit === 'big' && bigRenderedWithActor3d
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
      resetBodyDeform(now, true);
      miniClickState = null;
      const { x, y } = toBigNative(e.clientX, e.clientY);
      rest.touch(now);
      if(rest.sleep.sleeping){
        const part=bigRenderedWithActor3d?actor3d.capture({x,y},actorAlignment)?.kind:undefined;
        rest.press(x<bigAtlas.nativeSize.w/2?-1:1,part==='waist'||part==='tail');
      }
      rubPress = { pointerId: e.pointerId, screenX: e.screenX, screenY: e.screenY, x, y };
      return;
    }

    resetBodyDeform(now, true);
    miniClickState = {
      pointerId: e.pointerId,
      hit,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      moved: false,
    };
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

    if (miniClickState && miniClickState.pointerId === e.pointerId) {
      const state = miniClickState;
      miniClickState = null;
      releaseCaptureSafe(e.pointerId);

      if (allowClick && !state.moved) {
        // Clicking a mini cat closes competing floating panels and toggles its status card.
        if (contextMenu.isVisible) {
          contextMenuOpenSeq++;
          contextMenu.close({ immediate: true });
        }
        if (inputBubble.isOpen) inputBubble.close();
        if (sessionTray.isOpen) sessionTray.close();
        pinnedCardId = pinnedCardId === state.hit ? null : state.hit;
        window.pet?.markRead(state.hit);
        syncStatusCards(now);
        scheduleLayoutSync();
      }

      const hit = hitTest(e.clientX, e.clientY);
      setInteractive(hit !== null);
    }
  };

  canvas.addEventListener('pointerup', (e: PointerEvent) => {
    finishPointer(e, true);
  });

  canvas.addEventListener('pointercancel', (e: PointerEvent) => {
    finishPointer(e, false);
  });

  canvas.addEventListener('lostpointercapture', (e: PointerEvent) => {
    if (settings.actor3d && (dragState?.pointerId === e.pointerId || rubSession.activePointerId === e.pointerId ||
        rubPress?.pointerId === e.pointerId)) {
      finishPointer(e,false);
    }
  });

  document.addEventListener('pointerleave', () => {
    cancelActiveRub(performance.now());
    if (!dragState && !miniClickState) {
      hoverOverBigFeet = false;
      hoverOverBar = false;
      updateHoverBarVisibility();
      updateHoveredMini(null);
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

    const scale = settings.scale;
    // Open the menu beside the cat that was clicked, not on top of her.
    const MENU_GAP_NATIVE = 3;
    let catRightNative = e.clientX / scale;
    if (hit === 'big') {
      catRightNative = stagePad.x + bigAtlas.nativeSize.w;
    } else {
      const miniIdx = minis.findIndex((m) => m.id === hit);
      if (miniIdx >= 0) {
        const baseX = lastLayoutXs[miniIdx] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
        catRightNative = stagePad.x + baseX + miniAtlas.nativeSize.w;
      }
    }
    contextMenuAnchorNativeX = catRightNative + MENU_GAP_NATIVE;
    contextMenuAnchorContentY = (e.clientY - stageOffsetY) / scale;
    const pointer = {
      x: Math.round(contextMenuAnchorNativeX * scale),
      y: Math.round(e.clientY),
    };
    const seq = ++contextMenuOpenSeq;

    const fallbackState: MenuState = {
      visible: true,
      scale: settings.scale,
      brainModel: settings.brainModel,
      screenWatch: settings.screenWatch,
      lighting: settings.lighting,
      soundVolume: settings.soundVolume,
      soundMuted: settings.soundMuted,
      actor3d: settings.actor3d,
    };

    if (window.pet?.getMenuState) {
      void window.pet
        .getMenuState()
        .then((state) => {
          if (seq !== contextMenuOpenSeq) return;
          contextMenu.open(state ?? fallbackState, pointer);
        })
        .catch(() => {
          if (seq !== contextMenuOpenSeq) return;
          contextMenu.open(fallbackState, pointer);
        });
    } else {
      contextMenu.open(fallbackState, pointer);
    }
  });

  // Subscribe to IPC updates from main process
  syncCssGlobals();

  const isUserInteracting = (includeWaitingInput = true): boolean =>
    rubSession.isActive ||
    rubPress !== null ||
    Boolean(dragState?.dragging) ||
    pendingDrop !== null ||
    Boolean(bodyRun?.movesWindow) ||
    bigCat.dragPhase !== 'none' ||
    (inputBubble.isOpen && (includeWaitingInput || !inputBubble.isThinking)) ||
    contextMenu.isOpen ||
    quitPlea.isVisible;

  const speechIsObstructed = (): boolean =>
    document.hidden || isUserInteracting() || inputBubble.isThinking ||
    sessionTray.isOpen || Boolean(devPreviewPanel?.isOpen);

  window.pet?.onCursor?.((cursor) => {
    if (!document.hidden) gazeCursor = cursor;
    if(rest.sleep.inNest && !isUserInteracting() && !dragState && !miniClickState && cursor){
      const x=(cursor.x+stagePad.x)*settings.scale;
      const y=(cursor.y+stagePad.top)*settings.scale+stageOffsetY;
      const ui=document.elementFromPoint(x,y)?.closest('.px-interactive');
      setInteractive(!!ui || hitTest(x,y)!==null);
    }
  });
  document.addEventListener('visibilitychange', () => {
    rest.pause('hidden',document.hidden,performance.now(),Date.now());
    if (document.hidden) {
      if (settings.actor3d) {
        const now = performance.now();
        cancelActiveRub(now);
        resetBodyDeform(now,true);
        updateGrabStage();
      }
      quitPlea.cancel();
      gazeCursor = null;
      gaze?.update(performance.now(), null, { busyWithOtherAnim: true, overCat: false });
    }
  });

  if (window.pet) {
    window.pet.onSettings(applySettings);
    window.pet.onSessions(applySessions);
    window.pet.onTurnComplete?.((id,valid)=>rest.completed(id,valid,performance.now(),Date.now()));
    window.pet.onRestPause?.((reason,on)=>rest.pause(reason,on,performance.now(),Date.now()));
    window.pet.onMainBubble(message=>rest.bubble(message,performance.now(),({ kind, text: raw, retryId }) => {
      const text = plainText(raw);
      if (inputBubble.isOpen && kind !== 'notice') {
        inputBubble.setPreviewReply(kind === 'os' ? '（心声）' + text : text);
        return;
      }
      const action = retryId ? () => window.pet?.retryMain(retryId) : kind === 'reply' ? () => {
        inputBubble.open();
        inputBubble.setPreviewReply(text);
      } : undefined;
      speechBubble.showMain(kind, text, action);
      if (kind !== 'notice') triggerSpeechBlips(text, sfx);
    }));
    window.pet.onProposals((proposals: Proposal[]) => {
      if(proposals.length)rest.sleep.notice(performance.now());
      proposalBubble.setProposals(proposals);
    });
    window.pet.onBrainChunk((chunk: string, done: boolean) => {
      inputBubble.appendBrainChunk(chunk, done);
      if (chunk && inputBubble.isOpen) {
        triggerSpeechBlips(chunk, sfx);
      }
    });
    window.pet.onBrainLog((update) => brainDebugPanel.update(update));
    window.pet.onBrainIssue((context, message) => {
      if (context === 'ask' || inputBubble.isOpen) {
        inputBubble.showBrainIssue(message, context === 'ask');
      } else {
        speechBubble.showBrainIssue(message);
      }
    });
    window.pet.onChatAppended?.((entry: ChatEntry) => {
      historyPanel.appendEntry(entry);
    });
    window.pet.onMemoryChanged?.(() => {
      void memoryPanel.handleMemoryChanged();
    });
    window.pet.onConfirmQuit(() => {
      quitPlea.requestQuit();
    });
    window.pet.onSpeech((chunk, done) => {
      const wasVisible = speechBubble.isVisible;
      speechBubble.appendChunk(chunk, done);
      if (rest.quiet || speechIsObstructed()) {
        speechBubble.hide();
      } else {
        if (!wasVisible && speechBubble.isVisible) {
          talkScheduler.onSpeechShown(performance.now());
        }
        if (chunk && speechBubble.isVisible) {
          triggerSpeechBlips(chunk, sfx);
        }
      }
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
        syncPurr();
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
        interacting: rest.quiet || isUserInteracting(action.kind === 'move') || devPreviewAnim !== null,
        waitForSpeech,
        canMove: () => !rest.quiet && !dndActive && !isUserInteracting() && devPreviewAnim === null,
      }),
    );
    window.pet.onPerformRelease(() => bigCat.releasePerformances(performance.now()));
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
    const now = performance.now();
    if (window.pet && !rest.quiet && !rest.suspended && talkScheduler.due(now, {
      mood: mood.mood,
      dnd: dndActive,
      interacting: speechIsObstructed(),
      busy: userBusy,
    })) {
      // A quiet or discarded heartbeat still occupies this opportunity.
      talkScheduler.onSpoke(now);
      requestSpeech('heartbeat', false);
    }
  }, 1000);

  let lastCardSweepAt = 0;
  let lastPerformanceSequence = bigCat.performanceSequence;
  let wasLooking = false;
  let lastGazeRewardAt = -Infinity;
  let lastWalkSample: WalkAnimSample | null = null;
  let nextPetMoodAt = 0;
  let lastWalkScreenX: number | null = null;
  let wasDizzy = false;
  let wasInDizzySequence = false;

  const renderLoop = (now: number): void => {
    if(rest.suspended || document.hidden){requestAnimationFrame(renderLoop);return;}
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

    // Advance mini cats and trigger big cat reports on rising edge of reporting
    let removedAny = false;
    let anyMiniMoved = false;
    for (let i = minis.length - 1; i >= 0; i--) {
      const entry = minis[i];
      const prevDx = entry.frame.dx;
      const frame = entry.actor.update(now);
      entry.frame = frame;
      if (Math.abs(frame.dx - prevDx) > 0.01) {
        anyMiniMoved = true;
      }

      if (frame.reporting && !entry.wasReporting) {
        autoShowUntil.set(entry.id, now + AUTO_SHOW_CARD_MS);
        syncStatusCards(now);
        if (!mainId && entry.view.status === 'done') {
          reportBigCat('done', now);
        } else if (!mainId && entry.view.status === 'error') {
          reportBigCat('error', now);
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
      syncStatusCards(now);
      syncStageDimensions();
      positionUiElements();
    } else if (anyMiniMoved && (cardViews.size > 0 || toast.isVisible)) {
      positionUiElements();
    }

    // Periodically sweep expired auto-shown cards
    if (autoShowUntil.size > 0 && now - lastCardSweepAt >= 250) {
      lastCardSweepAt = now;
      syncStatusCards(now);
    }

    const pet = bigCat.petting;
    const wall=Date.now();
    const scale=settings.scale;
    const room=workArea && actor3d.canNest && settings.actor3d && !reduced ? {
      ...workArea.workArea,windowX:workArea.x,scale,
      center:workArea.x+(stagePad.x-margin.x+actorAlignment.offsetX+64)*scale,
    }:undefined;
    rest.step(now,wall,{room,shaken:actor3d.shaken,interacting:isUserInteracting(),
      blocked:isUserInteracting() || roam.isRoaming || (!rest.walking && !!walkState?.walking) ||
        devPreviewAnim!==null || inputBubble.isThinking || mainStatus==='working' || mainStatus==='thinking'});
    updateGrabStage();
    roam.updatePet(now,pet,dndActive || reduced);
    rest.petProgress(wall);
    if (!pet.rubbing && rubSession.isActive) cancelActiveRub(now);
    if (pet.moving && now>=nextPetMoodAt) {
      mood.apply({kind:pet.annoyed ? 'pet_annoyed' : 'pet_enjoy'},now);
      bigCat.setMood(mood.mood,now);
      nextPetMoodAt = now+PET.moodEvery;
    }

    // Advance roaming state before big cat updates its animation
    roam.update(now, {
      wantsRoam: !rest.quiet && bigCat.wantsRoam,
      dnd: dndActive,
      busy: userBusy,
      interacting: isUserInteracting() || devPreviewAnim !== null,
      dragging: Boolean(dragState?.dragging),
    });

    // Advance big cat
    const gazeAnim = gaze?.update(now, gazeCursor, {
      busyWithOtherAnim: document.hidden || devPreviewAnim !== null || bigCat.busyWithOtherAnim,
      overCat: gazeCursor !== null && isOverBigCat(gazeCursor.x, gazeCursor.y),
    }) ?? null;
    bigCat.setGaze(gazeAnim);
    const rawBigAnim = devPreviewAnim ?? (roam.restSide && pet.phase==='idle' ? 'sulk' : bigCat.update(now));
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
    const looking = gazeAnim !== null && rawBigAnim === gazeAnim;
    if (looking && !wasLooking && now - lastGazeRewardAt >= 60_000) {
      lastGazeRewardAt = now;
      mood.apply({ kind: 'delta', delta: { curiosity: 5 } }, now);
      bigCat.setMood(mood.mood, now);
    }
    wasLooking = looking;
    const sel = selectBigPlayback(bigAtlas, rawBigAnim);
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
    syncPurr();
    canvas.dataset.sleepPhase = rest.sleep.phase;
    canvas.dataset.bigAnim = sel.anim;
    canvas.dataset.bigMode = activeBigMode;
    // Keep the atlas player primed with its own fallback if the 3D draw fails.
    lastBigAnimName = settings.actor3d && devPreviewAnim === null
      ? bigCat.preferredRubPose ?? rawBigAnim : rawBigAnim;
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
        lastWalkDeltaNative = WALK_SPEED * (Math.min(dtMs, 100) / 1000);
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
    drawStage(hideShadow ? -1 : 0);
    updateGrabStage();
    if (actor3d.grabBounds || actor3d.sleepOffset) positionUiElements();
    lastWalkDeltaNative = 0;

    requestAnimationFrame(renderLoop);
  };

  requestAnimationFrame(renderLoop);
}

boot().catch((err) => {
  console.error('[renderer] Failed to initialize pet stage:', err);
});
