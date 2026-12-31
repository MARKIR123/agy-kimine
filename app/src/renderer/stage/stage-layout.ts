/**
 * Pure stage-dimension & UI-space calculations for the Big Cat desktop window.
 * Zero DOM dependencies so every invariant (single-counted margins, 1x/1.5x/2x
 * logical physics width, edge-aware menu expansion, and negative-coordinate
 * monitor handling) is directly unit-testable.
 */

export interface StageMargin {
  x: number;
  right: number;
  y: number;
}

export interface StagePadLike {
  x: number;
  top: number;
  bottom: number;
}

export interface Size2D {
  width: number;
  height: number;
}

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RequiredUiSpaceInput {
  scale: number;
  bigSize: { w: number; h: number };
  /** Normal (un-expanded) padding around the big cat sprite. Preferred over stagePad. */
  normalPad?: StagePadLike;
  /** Current stagePad (used as fallback when normalPad is omitted; margin is stripped). */
  stagePad: StagePadLike;
  hoverBarSpace: number;
  overflowCount: number;
  overflowBadgeSpace: number;
  margin: StageMargin;
  quitPlea?: Size2D | null;
  inputBubble?: Size2D | null;
  speechBubble?: Size2D | null;
  sessionTray?: Size2D | null;
  devPreview?: Size2D | null;
  contextMenu?: {
    main: Size2D;
    maxSubmenu: Size2D;
    /** Kept optional for compatibility; side selection uses workArea + cat screen bounds. */
    anchorNativeX?: number;
  } | null;
  rightPanel?: Size2D | null;
  /** Screen workArea DIPs for choosing left/right context menu expansion without pushing the cat. */
  workArea?: ScreenRect | null;
  /** Outer window position DIPs (fallback when catScreenCenterX is not supplied). */
  windowPos?: { x: number; y: number } | null;
  /** Invariant screen-space horizontal center of the big cat in DIPs. */
  catScreenCenterX?: number | null;
  /** Screen-space top of the stage before any extra height, in DIPs. */
  stageScreenY?: number | null;
}

export interface RequiredUiSpace {
  topPadNative: number;
  minTotalWidthNative: number;
  rightPadNative: number;
  leftUiPadNative: number;
  rightUiPadNative: number;
  contextMenuSide: 'right' | 'left';
}

export interface StageDimensionsResult {
  topPadNative: number;
  extraTopUiNative: number;
  leftExtraNative: number;
  rightExtraNative: number;
  topExtraNative: number;
  nativeW: number;
  nativeH: number;
  pixelW: number;
  pixelH: number;
  stageOffsetY: number;
  grabInset?: { x: number; right: number; y: number };
  centerOffsetX: number;
  footOffsetY: number;
  logicalWidthPx: number;
  contextMenuSide: 'right' | 'left';
}

export const CONTEXT_MENU_GAP_NATIVE = 3;
export const CONTEXT_MENU_MARGIN_NATIVE = 4;
const BUBBLE_EDGE_MARGIN_NATIVE = 3;

function resolveNormalPad(input: RequiredUiSpaceInput): StagePadLike {
  if (input.normalPad) return input.normalPad;
  return {
    x: Math.max(0, input.stagePad.x - input.margin.x),
    top: Math.max(0, input.stagePad.top - input.margin.y),
    bottom: Math.max(0, input.stagePad.bottom - input.margin.y),
  };
}

/**
 * Choose whether the root context menu opens to the right or left of the cat,
 * based on remaining screen workArea space. Never pushes the cat.
 */
export function chooseContextMenuSide(
  catLeftScreen: number,
  catRightScreen: number,
  menuSize: Size2D,
  submenuSize: Size2D,
  workArea: ScreenRect | null | undefined,
  scale: number,
): 'right' | 'left' {
  if (!workArea) return 'right';
  const gapPx = Math.round(CONTEXT_MENU_GAP_NATIVE * scale);
  const edgeMarginPx = Math.round(CONTEXT_MENU_MARGIN_NATIVE * scale);
  const spaceRight = workArea.x + workArea.width - edgeMarginPx - (catRightScreen + gapPx);
  const spaceLeft = catLeftScreen - gapPx - (workArea.x + edgeMarginPx);
  const needBoth = menuSize.width + submenuSize.width + Math.round(CONTEXT_MENU_GAP_NATIVE * scale);
  const needMain = menuSize.width;

  if (spaceRight >= needBoth) return 'right';
  if (spaceLeft >= needBoth) return 'left';
  if (spaceRight >= needMain) return 'right';
  if (spaceLeft >= needMain) return 'left';
  return spaceLeft > spaceRight ? 'left' : 'right';
}

export function computeRequiredUiSpacePure(input: RequiredUiSpaceInput): RequiredUiSpace {
  const { scale, bigSize, hoverBarSpace } = input;
  const normalPad = resolveNormalPad(input);
  let topPadNative = 0;
  let leftUiPadNative = 0;
  let rightUiPadNative = input.overflowCount > 0 ? input.overflowBadgeSpace : 0;
  let contextMenuSide: 'right' | 'left' = 'right';

  // Centered floating UI above Big Cat only needs the symmetric overhang beyond normalPad.x
  // (never stagePad.x, which may already include grab/nest margin.x!).
  const measureTopFromBig = (measured: Size2D, minNativeH: number, minNativeW: number): number => {
    const measuredH = measured.height > 0 ? Math.ceil(measured.height / scale) : minNativeH;
    const measuredW = measured.width > 0 ? Math.ceil(measured.width / scale) : minNativeW;
    const halfNeeded = measuredW / 2 + BUBBLE_EDGE_MARGIN_NATIVE;
    const sideOverhang = Math.max(0, Math.ceil(halfNeeded - bigSize.w / 2 - normalPad.x));
    leftUiPadNative = Math.max(leftUiPadNative, sideOverhang);
    rightUiPadNative = Math.max(rightUiPadNative, sideOverhang);
    return Math.max(minNativeH, measuredH) + 10;
  };

  let bigStackTop = 0;
  if (input.quitPlea) {
    bigStackTop += measureTopFromBig(input.quitPlea, 42, 136);
  } else if (input.inputBubble) {
    bigStackTop += measureTopFromBig(input.inputBubble, 66, 174);
  } else if (input.speechBubble) {
    bigStackTop += measureTopFromBig(input.speechBubble, 22, 128);
  }
  if (bigStackTop > 0) {
    bigStackTop += 6;
  }
  topPadNative = Math.max(topPadNative, bigStackTop);

  if (input.sessionTray) {
    topPadNative = Math.max(topPadNative, measureTopFromBig(input.sessionTray, 96, 170) + 4);
  }

  if (input.devPreview) {
    topPadNative = Math.max(topPadNative, measureTopFromBig(input.devPreview, 128, 170) + 4);
  }

  const fullStageH = bigSize.h + normalPad.top + normalPad.bottom + hoverBarSpace;
  // On the taskbar the lower part of the stage hangs below the work area. Panels cannot use it.
  const area = input.workArea;
  const hidden = area && typeof input.stageScreenY === 'number'
    ? Math.ceil((input.stageScreenY - area.y - area.height) / scale) + fullStageH : 0;
  const baseStageH = fullStageH - Math.min(fullStageH, Math.max(0, hidden));

  if (input.contextMenu) {
    const { main, maxSubmenu } = input.contextMenu;
    const mainNativeW = Math.ceil(main.width / scale);
    const mainNativeH = Math.ceil(main.height / scale);
    const subNativeW = Math.ceil(maxSubmenu.width / scale);
    const subNativeH = Math.ceil(maxSubmenu.height / scale);
    // Match context-menu.ts positionSubmenu gapPx = 3 * scale plus 1 native px rounding cushion.
    const subGapNative = CONTEXT_MENU_GAP_NATIVE;
    const fullSpanNative =
      CONTEXT_MENU_GAP_NATIVE + mainNativeW + subGapNative + subNativeW + CONTEXT_MENU_MARGIN_NATIVE + 1;

    const catHalfW = (bigSize.w / 2) * scale;
    let catLeftScreen: number | null = null;
    let catRightScreen: number | null = null;
    if (typeof input.catScreenCenterX === 'number' && Number.isFinite(input.catScreenCenterX)) {
      catLeftScreen = input.catScreenCenterX - catHalfW;
      catRightScreen = input.catScreenCenterX + catHalfW;
    } else if (input.windowPos) {
      catLeftScreen = input.windowPos.x + input.stagePad.x * scale;
      catRightScreen = catLeftScreen + bigSize.w * scale;
    }

    contextMenuSide =
      catLeftScreen !== null && catRightScreen !== null
        ? chooseContextMenuSide(catLeftScreen, catRightScreen, main, maxSubmenu, input.workArea, scale)
        : 'right';

    const workArea = input.workArea;
    if (workArea && catLeftScreen !== null && catRightScreen !== null) {
      const maxRightRoom = Math.max(0, Math.ceil((workArea.x + workArea.width - catRightScreen) / scale));
      const maxLeftRoom = Math.max(0, Math.ceil((catLeftScreen - workArea.x) / scale));

      if (contextMenuSide === 'right') {
        const rightRoom = Math.min(fullSpanNative, maxRightRoom);
        rightUiPadNative = Math.max(rightUiPadNative, Math.max(0, rightRoom - normalPad.x));
        // If screen is too narrow to hold both menu and submenu on the right, allow room on the left for clamping/submenu flip.
        const shortfall = fullSpanNative - rightRoom;
        if (shortfall > 0) {
          const leftRoom = Math.min(shortfall, maxLeftRoom);
          leftUiPadNative = Math.max(leftUiPadNative, Math.max(0, leftRoom - normalPad.x));
        }
      } else {
        const leftRoom = Math.min(fullSpanNative, maxLeftRoom);
        leftUiPadNative = Math.max(leftUiPadNative, Math.max(0, leftRoom - normalPad.x));
        const shortfall = fullSpanNative - leftRoom;
        if (shortfall > 0) {
          const rightRoom = Math.min(shortfall, maxRightRoom);
          rightUiPadNative = Math.max(rightUiPadNative, Math.max(0, rightRoom - normalPad.x));
        }
      }
    } else {
      rightUiPadNative = Math.max(rightUiPadNative, Math.max(0, fullSpanNative - normalPad.x));
    }

    const neededMenuH = Math.max(mainNativeH, subNativeH) + CONTEXT_MENU_MARGIN_NATIVE * 2;
    if (neededMenuH > baseStageH) {
      topPadNative = Math.max(topPadNative, neededMenuH - baseStageH);
    }
  }

  if (input.rightPanel) {
    const panelNativeW = Math.ceil(input.rightPanel.width / scale) || 196;
    const panelNativeH = Math.ceil(input.rightPanel.height / scale) || 156;
    const neededRight = CONTEXT_MENU_GAP_NATIVE + panelNativeW + CONTEXT_MENU_MARGIN_NATIVE;
    rightUiPadNative = Math.max(rightUiPadNative, Math.max(0, neededRight - normalPad.x));

    const neededPanelH = panelNativeH + CONTEXT_MENU_MARGIN_NATIVE * 2;
    if (neededPanelH > baseStageH) {
      topPadNative = Math.max(topPadNative, neededPanelH - baseStageH);
    }
  }

  const minTotalWidthNative = bigSize.w + normalPad.x * 2 + leftUiPadNative + rightUiPadNative;

  return {
    topPadNative,
    minTotalWidthNative,
    rightPadNative: rightUiPadNative,
    leftUiPadNative,
    rightUiPadNative,
    contextMenuSide,
  };
}

export function computeStageDimensionsPure(
  input: RequiredUiSpaceInput & { baseline: number; grabStage?: boolean },
): StageDimensionsResult {
  const { scale, bigSize, hoverBarSpace, margin, baseline } = input;
  const normalPad = resolveNormalPad(input);
  const space = computeRequiredUiSpacePure({ ...input, normalPad });

  // Merge temporary UI overhang and grab/nest/tidy margins with Math.max so each margin is counted at most once.
  const leftExtraNative = Math.max(space.leftUiPadNative, margin.x);
  const rightExtraNative = Math.max(space.rightUiPadNative, margin.right);
  const topExtraNative = Math.max(space.topPadNative, margin.y);
  const extraTopUiNative = Math.max(0, topExtraNative - margin.y);

  const baseNativeW = bigSize.w + normalPad.x * 2;
  const nativeW = baseNativeW + leftExtraNative + rightExtraNative;
  const nativeH = bigSize.h + normalPad.top + normalPad.bottom + topExtraNative + margin.y + hoverBarSpace;

  const baseLogicalW = Math.max(1, Math.ceil(baseNativeW * scale));
  const leftInsetPx = Math.round(leftExtraNative * scale);
  const rightInsetPx = Math.round(rightExtraNative * scale);
  const topInsetPx = Math.round(topExtraNative * scale);

  const pixelW = baseLogicalW + leftInsetPx + rightInsetPx;
  const pixelH = Math.max(1, Math.ceil(nativeH * scale));
  const stageOffsetY = Math.round(extraTopUiNative * scale);
  const hasInset = leftInsetPx > 0 || rightInsetPx > 0 || topInsetPx > 0;
  const grabInset = hasInset
    ? { x: leftInsetPx, right: rightInsetPx, y: topInsetPx }
    : undefined;

  const centerOffsetX = Math.round(leftInsetPx + (normalPad.x + bigSize.w / 2) * scale);
  const footOffsetY = Math.round(topInsetPx + (normalPad.top + baseline + 1) * scale);

  return {
    topPadNative: space.topPadNative,
    extraTopUiNative,
    leftExtraNative,
    rightExtraNative,
    topExtraNative,
    nativeW,
    nativeH,
    pixelW,
    pixelH,
    stageOffsetY,
    grabInset,
    centerOffsetX,
    footOffsetY,
    logicalWidthPx: pixelW - (grabInset ? grabInset.x + grabInset.right : 0),
    contextMenuSide: space.contextMenuSide,
  };
}
