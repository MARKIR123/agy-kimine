export const SHADOW_COLOR = '#1b142e';
export const SHADOW_BASE_ALPHA = 0.35;
export const SHADOW_WIDTH_RATIO = 0.6;
export const SHADOW_HEIGHT = 3;
export const SHADOW_MIN_WIDTH_FACTOR = 0.4;
export const SHADOW_MIN_ALPHA_FACTOR = 0.25;
export const SHADOW_WIDTH_HEIGHT_SCALE = 80;
export const SHADOW_ALPHA_HEIGHT_SCALE = 60;

export interface ShadowRect {
  w: number;
  h: number;
  alpha: number;
}

/**
 * Compute the native-pixel drop shadow ellipse dimensions and opacity for a
 * given body width and height above ground (both in native pixels).
 */
export function shadowRect(
  bodyWidth: number,
  heightAboveGround: number,
): ShadowRect {
  if (!Number.isFinite(bodyWidth) || bodyWidth <= 0) {
    return { w: 0, h: 0, alpha: 0 };
  }
  const h =
    Number.isFinite(heightAboveGround) && heightAboveGround > 0
      ? heightAboveGround
      : 0;
  const widthFactor = Math.max(
    SHADOW_MIN_WIDTH_FACTOR,
    1 - h / SHADOW_WIDTH_HEIGHT_SCALE,
  );
  const alphaFactor = Math.max(
    SHADOW_MIN_ALPHA_FACTOR,
    1 - h / SHADOW_ALPHA_HEIGHT_SCALE,
  );
  const w = Math.max(1, Math.round(bodyWidth * SHADOW_WIDTH_RATIO * widthFactor));
  return {
    w,
    h: SHADOW_HEIGHT,
    alpha: SHADOW_BASE_ALPHA * alphaFactor,
  };
}

/**
 * Draw a crisp, pixel-grid-aligned horizontal ellipse shadow centered at
 * `(x, groundY)` in canvas coordinates using integer native-pixel spans.
 */
export function drawShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  groundY: number,
  scale: number,
  rect: ShadowRect,
): void {
  if (
    rect.w <= 0 ||
    rect.h <= 0 ||
    rect.alpha <= 0 ||
    !Number.isFinite(scale) ||
    scale <= 0
  ) {
    return;
  }

  const w = Math.round(rect.w);
  const h = Math.round(rect.h);
  if (w <= 0 || h <= 0) {
    return;
  }

  const leftNative = Math.round(x / scale - w / 2);
  const leftPx = Math.round(leftNative * scale);
  const topPx = Math.round(groundY - Math.floor(h / 2) * scale);

  ctx.save();
  ctx.fillStyle = SHADOW_COLOR;
  ctx.globalAlpha = rect.alpha;

  for (let row = 0; row < h; row++) {
    const ry = h === 1 ? 0 : (row + 0.5 - h / 2) / (h / 2);
    const frac = Math.sqrt(Math.max(0, 1 - ry * ry));
    const rawW = Math.max(1, Math.round(w * frac));
    const inset = Math.floor((w - rawW) / 2);
    const spanW = Math.max(1, w - inset * 2);

    const rx = Math.round(leftPx + inset * scale);
    const ryPx = Math.round(topPx + row * scale);
    const rw = Math.round(spanW * scale);
    const rh = Math.round(topPx + (row + 1) * scale) - ryPx;
    ctx.fillRect(rx, ryPx, rw, rh);
  }

  ctx.restore();
}
