import './ui/style.css';
import {
  BRAIN_MODEL,
  STAGE_MARGIN_BOTTOM,
  STAGE_MARGIN_TOP,
  STAGE_MARGIN_X,
  STAGE_MINI_GAP,
} from '../shared/config.js';
import type {
  ProgressView,
  Proposal,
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
import { PixelToast, ProposalBubble } from './ui/bubble.js';
import { StatusCardView } from './ui/card.js';
import { HoverBar, OverflowBadge } from './ui/hoverbar.js';
import { InputBubble } from './ui/input.js';
import { SessionTray } from './ui/tray.js';

const bigAtlas = bigAtlasRaw as AtlasJson;
const miniAtlas = miniAtlasRaw as AtlasJson;

// Native-pixel space reserved below Big Cat's feet so the hoverbar never shifts the stage.
const HOVER_BAR_SPACE = 18;
const OVERFLOW_BADGE_SPACE = 32;
const AUTO_SHOW_CARD_MS = 5000;
const HOVER_LEAVE_DELAY_MS = 280;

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
  const bigCat = new BigCatBrain({ now: performance.now() });

  const minis: MiniEntry[] = [];
  let allSessions: SessionView[] = [];
  let overflowCount = 0;

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let settings: Settings = {
    scale: 2,
    brainModel: BRAIN_MODEL,
    reducedMotion: reducedMotionQuery.matches,
  };
  let lastReducedMotion = settings.reducedMotion || reducedMotionQuery.matches;
  let lastStageW = 0;
  let lastStageH = 0;
  let stageOffsetY = 0;
  let interactive = false;
  let dragState: DragState | null = null;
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
    bigPlayer.play(bigPlayer.current, { restart: true });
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

  const inputBubble = new InputBubble({
    onSendDirect: async (targetId, body) => {
      await window.pet?.send(targetId, body);
    },
    onAskBrain: (text) => {
      window.pet?.askBrain(text);
    },
    onOpenChange: (open) => {
      window.pet?.setFocusable(open);
      bigCat.setListening(open, performance.now());
      if (open && sessionTray.isOpen) {
        sessionTray.close();
      }
      refreshHoverBarState();
      scheduleLayoutSync();
    },
    onThinkingChange: (thinking) => {
      bigCat.setThinking(thinking, performance.now());
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });

  const proposalBubble = new ProposalBubble({
    onAccept: (id) => {
      window.pet?.acceptProposal(id);
    },
    onReject: (id) => {
      window.pet?.rejectProposal(id);
    },
    onLayoutChange: () => scheduleLayoutSync(),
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
      refreshHoverBarState();
      scheduleLayoutSync();
    },
    onLayoutChange: () => scheduleLayoutSync(),
  });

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
        if (inputBubble.isOpen) {
          inputBubble.close();
        }
        sessionTray.open();
      }
      refreshHoverBarState();
    },
    onHideClick: () => {
      hoverBar.setVisible(false);
      inputBubble.close();
      sessionTray.close();
      window.pet?.hide?.();
    },
    onHoverChange: (hovered) => {
      hoverOverBar = hovered;
      updateHoverBarVisibility();
    },
  });

  const overflowBadge = new OverflowBadge(() => {
    if (inputBubble.isOpen) {
      inputBubble.close();
    }
    sessionTray.toggle();
    refreshHoverBarState();
  });

  uiRoot.append(
    hoverBar.element,
    overflowBadge.element,
    sessionTray.element,
    inputBubble.element,
    proposalBubble.element,
    toast.element,
  );

  const refreshHoverBarState = (): void => {
    const hasUnread = allSessions.some(
      (s) =>
        s.unread ||
        s.status === 'waiting' ||
        s.status === 'maybe-waiting' ||
        s.status === 'error',
    );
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

    // Pick a single focused status card to avoid overlapping cards across closely-spaced mini cats.
    // Priority: hovered mini/card > pinned card > pending permission > most recently triggered auto-show.
    let chosenId: string | null = null;
    if (hoveredMiniId && sessionById.has(hoveredMiniId)) {
      chosenId = hoveredMiniId;
    } else if (hoveredCardId && sessionById.has(hoveredCardId)) {
      chosenId = hoveredCardId;
    } else if (pinnedCardId && sessionById.has(pinnedCardId)) {
      chosenId = pinnedCardId;
    } else {
      for (const [id, info] of sessionById.entries()) {
        if (info.session.permission) {
          chosenId = id;
          break;
        }
      }
      if (!chosenId) {
        let latestUntil = 0;
        for (const [id, until] of autoShowUntil.entries()) {
          if (until > now && until > latestUntil && sessionById.has(id)) {
            latestUntil = until;
            chosenId = id;
          }
        }
      }
    }

    if (chosenId) {
      activeIds.add(chosenId);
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
            inputBubble.open(`@${slotIndex}号 `);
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
              toast.show('已复制对话 ID');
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
      minTotalWidthNative = Math.max(minTotalWidthNative, measuredW + STAGE_MARGIN_X * 2);
      return Math.max(minNativeH, measuredH) + 10;
    };

    // Big Cat top stack (Input Bubble and/or Proposal Bubble)
    let bigStackTop = 0;
    if (inputBubble.isOpen) {
      bigStackTop += measureTopFromBig(inputBubble.element, 66, 174);
    }
    if (proposalBubble.hasProposals) {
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

    // Status Cards above Mini Cats (mini cats are shorter than big cat, so card top may or may not exceed big cat top!)
    const miniHeadOffsetFromBigTop =
      bigAtlas.baseline - miniAtlas.baseline; // 120 - 62 = 58 native px below big cat top!
    for (const [id, card] of cardViews.entries()) {
      const measuredH = card.element.offsetHeight > 0 ? Math.ceil(card.element.offsetHeight / scale) : 76;
      const measuredW = card.element.offsetWidth > 0 ? Math.ceil(card.element.offsetWidth / scale) : 150;
      const neededAboveBigTop = Math.max(0, measuredH + 14 - miniHeadOffsetFromBigTop);
      topPadNative = Math.max(topPadNative, neededAboveBigTop);

      const miniIdx = minis.findIndex((m) => m.id === id);
      if (miniIdx >= 0) {
        const baseX = lastLayoutXs[miniIdx] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
        const centerNativeX = STAGE_MARGIN_X + baseX + miniAtlas.nativeSize.w / 2;
        const cardRightEdge = centerNativeX + measuredW / 2 + 6;
        minTotalWidthNative = Math.max(minTotalWidthNative, Math.ceil(cardRightEdge));
      } else {
        minTotalWidthNative = Math.max(minTotalWidthNative, measuredW + STAGE_MARGIN_X * 2);
      }
    }

    if (toast.isVisible) {
      topPadNative = Math.max(topPadNative, 26);
      const toastW = toast.element.offsetWidth > 0 ? Math.ceil(toast.element.offsetWidth / scale) : 110;
      minTotalWidthNative = Math.max(minTotalWidthNative, toastW + STAGE_MARGIN_X * 2);
    }

    return { topPadNative, minTotalWidthNative, rightPadNative };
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

    const baseNativeW = layout.width + STAGE_MARGIN_X * 2 + rightPadNative;
    const nativeW = Math.max(baseNativeW, minTotalWidthNative);
    const nativeH =
      topPadNative +
      bigAtlas.nativeSize.h +
      STAGE_MARGIN_TOP +
      STAGE_MARGIN_BOTTOM +
      HOVER_BAR_SPACE;

    const scale = settings.scale;
    stageOffsetY = Math.round(topPadNative * scale);

    const pixelW = Math.max(1, Math.ceil(nativeW * scale));
    const pixelH = Math.max(1, Math.ceil(nativeH * scale));

    if (pixelW !== lastStageW || pixelH !== lastStageH) {
      lastStageW = pixelW;
      lastStageH = pixelH;
      canvas.width = pixelW;
      canvas.height = pixelH;
      canvas.style.width = `${pixelW}px`;
      canvas.style.height = `${pixelH}px`;
      uiRoot.style.width = `${pixelW}px`;
      uiRoot.style.height = `${pixelH}px`;
      window.pet?.setStageSize(pixelW, pixelH);
    }
  };

  const clampLeft = (desiredLeft: number, width: number, margin: number): number => {
    const maxLeft = Math.max(margin, lastStageW - width - margin);
    return Math.round(Math.min(maxLeft, Math.max(margin, desiredLeft)));
  };

  const positionUiElements = (): void => {
    const scale = settings.scale;
    const margin = 3 * scale;
    const bigX = STAGE_MARGIN_X * scale;
    const bigY = stageOffsetY + STAGE_MARGIN_TOP * scale;
    const bigW = bigAtlas.nativeSize.w * scale;
    const bigCenterX = bigX + bigW / 2;
    const bigFeetY = stageOffsetY + (STAGE_MARGIN_TOP + bigAtlas.baseline) * scale;

    // 1. Hover bar directly under Big Cat's feet
    if (hoverBar.visible) {
      const barW = hoverBar.element.offsetWidth || 56 * scale;
      hoverBar.element.style.left = `${clampLeft(bigCenterX - barW / 2, barW, margin)}px`;
      hoverBar.element.style.top = `${Math.round(bigFeetY + 1 * scale)}px`;
    }

    // 2. "+N" overflow badge beside last Mini Cat
    if (overflowCount > 0 && minis.length > 0) {
      const lastIdx = minis.length - 1;
      const lastBaseX = lastLayoutXs[lastIdx] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
      const lastMiniX = (STAGE_MARGIN_X + lastBaseX + minis[lastIdx].frame.dx) * scale;
      const miniTopY =
        stageOffsetY +
        (STAGE_MARGIN_TOP + bigAtlas.baseline - miniAtlas.baseline) * scale;
      const badgeX = lastMiniX + miniAtlas.nativeSize.w * scale + 3 * scale;
      const badgeY = miniTopY + Math.round(miniAtlas.nativeSize.h * 0.48 * scale);
      overflowBadge.element.style.left = `${Math.round(badgeX)}px`;
      overflowBadge.element.style.top = `${Math.round(badgeY)}px`;
    }

    // 3. Input Bubble & Proposal Bubble stacked above Big Cat's head (top-anchored)
    let bigStackBottomY = bigY - 5 * scale;
    if (inputBubble.isOpen) {
      const w = inputBubble.element.offsetWidth || 168 * scale;
      const h = inputBubble.element.offsetHeight || 66 * scale;
      const top = Math.max(margin, bigStackBottomY - h);
      inputBubble.element.style.left = `${clampLeft(bigCenterX - w / 2, w, margin)}px`;
      inputBubble.element.style.top = `${Math.round(top)}px`;
      bigStackBottomY = top - 6 * scale;
    }

    if (proposalBubble.hasProposals) {
      const w = proposalBubble.element.offsetWidth || 164 * scale;
      const h = proposalBubble.element.offsetHeight || 64 * scale;
      const top = Math.max(margin, bigStackBottomY - h);
      proposalBubble.element.style.left = `${clampLeft(bigCenterX - w / 2, w, margin)}px`;
      proposalBubble.element.style.top = `${Math.round(top)}px`;
    }

    // 4. Session Tray above Big Cat (top-anchored)
    if (sessionTray.isOpen) {
      const w = sessionTray.element.offsetWidth || 164 * scale;
      const h = sessionTray.element.offsetHeight || 96 * scale;
      const top = Math.max(margin, bigY - 5 * scale - h);
      sessionTray.element.style.left = `${clampLeft(bigCenterX - w / 2, w, margin)}px`;
      sessionTray.element.style.top = `${Math.round(top)}px`;
    }

    // 5. Status Cards cleanly above their Mini Cats (top-anchored)
    const miniHeadY =
      stageOffsetY +
      (STAGE_MARGIN_TOP + bigAtlas.baseline - miniAtlas.baseline) * scale;
    for (const [id, card] of cardViews.entries()) {
      const miniIdx = minis.findIndex((m) => m.id === id);
      const cardW = card.element.offsetWidth || 144 * scale;
      const cardH = card.element.offsetHeight || 76 * scale;
      if (miniIdx >= 0) {
        const entry = minis[miniIdx];
        const baseX = lastLayoutXs[miniIdx] ?? bigAtlas.nativeSize.w + STAGE_MINI_GAP;
        const centerX =
          (STAGE_MARGIN_X + baseX + entry.frame.dx + miniAtlas.nativeSize.w / 2) *
          scale;
        const top = Math.max(margin, miniHeadY - 5 * scale - cardH);
        card.element.style.left = `${clampLeft(centerX - cardW / 2, cardW, margin)}px`;
        card.element.style.top = `${Math.round(top)}px`;
      } else {
        // Overflow session selected from tray -> anchor neatly above Big Cat
        const top = Math.max(margin, bigY - 5 * scale - cardH);
        card.element.style.left = `${clampLeft(bigCenterX - cardW / 2, cardW, margin)}px`;
        card.element.style.top = `${Math.round(top)}px`;
      }
    }

    // 6. Pixel Toast anchored near top-right of stage so it doesn't cover Big Cat's bubbles
    if (toast.isVisible) {
      const toastW = toast.element.offsetWidth || 100 * scale;
      toast.element.style.left = `${clampLeft(lastStageW - toastW - margin, toastW, margin)}px`;
      toast.element.style.top = `${Math.round(margin)}px`;
    }
  };

  const applySettings = (next: Settings): void => {
    settings = next;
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
          bigCat.report('waiting', now);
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
          bigCat.report('waiting', now);
          autoShowUntil.set(view.id, now + AUTO_SHOW_CARD_MS);
        } else if (view.status === 'done') {
          bigCat.report('done', now);
          autoShowUntil.set(view.id, now + AUTO_SHOW_CARD_MS);
        } else if (view.status === 'error') {
          bigCat.report('error', now);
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

  const hitTest = (clientX: number, clientY: number): 'big' | string | null => {
    const scale = settings.scale;
    const nx = clientX / scale;
    const ny = (clientY - stageOffsetY) / scale;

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

  const isInBigFeetZone = (clientX: number, clientY: number): boolean => {
    const scale = settings.scale;
    const nx = clientX / scale;
    const ny = (clientY - stageOffsetY) / scale;
    const bigX = STAGE_MARGIN_X;
    const bigY = STAGE_MARGIN_TOP;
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

  // Global pointermove so both canvas sprites AND #ui-root controls coordinate click-through cleanly.
  window.addEventListener('pointermove', (e: PointerEvent) => {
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

    const overUi =
      e.target instanceof Element && e.target.closest('.px-interactive') !== null;

    if (overUi) {
      setInteractive(true);
      return;
    }

    const hit = hitTest(e.clientX, e.clientY);
    setInteractive(hit !== null);

    hoverOverBigFeet = isInBigFeetZone(e.clientX, e.clientY);
    updateHoverBarVisibility();

    if (hit && hit !== 'big') {
      updateHoveredMini(hit);
    } else {
      updateHoveredMini(null);
    }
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
    } else if (allowClick && state.hit !== 'big') {
      // Clicking a mini cat pins/toggles its status card and marks it read.
      pinnedCardId = pinnedCardId === state.hit ? null : state.hit;
      window.pet?.markRead(state.hit);
      syncStatusCards(now);
      scheduleLayoutSync();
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

  document.addEventListener('pointerleave', () => {
    if (!dragState) {
      hoverOverBigFeet = false;
      hoverOverBar = false;
      updateHoverBarVisibility();
      updateHoveredMini(null);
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
  syncCssGlobals();

  if (window.pet) {
    window.pet.onSettings(applySettings);
    window.pet.onSessions(applySessions);
    window.pet.onProposals((proposals: Proposal[]) => {
      proposalBubble.setProposals(proposals);
    });
    window.pet.onBrainChunk((chunk: string, done: boolean) => {
      inputBubble.appendBrainChunk(chunk, done);
    });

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
    positionUiElements();
  }

  let lastCardSweepAt = 0;

  const renderLoop = (now: number): void => {
    const reduced = isReducedMotion();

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
      syncStatusCards(now);
      syncStageDimensions();
      positionUiElements();
    } else if (anyMiniMoved && cardViews.size > 0) {
      positionUiElements();
    }

    // Periodically sweep expired auto-shown cards
    if (autoShowUntil.size > 0 && now - lastCardSweepAt >= 250) {
      lastCardSweepAt = now;
      syncStatusCards(now);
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
    const bigDrawY = Math.round(stageOffsetY + STAGE_MARGIN_TOP * scale);
    bigPlayer.draw(ctx, bigDrawX, bigDrawY, scale);

    const groundY = STAGE_MARGIN_TOP + bigAtlas.baseline;
    const miniDrawY = Math.round(stageOffsetY + (groundY - miniAtlas.baseline) * scale);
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
