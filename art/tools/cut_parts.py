#!/usr/bin/env python3
"""
Layered Pixel Puppet Part-Cutting Tool (cut_parts.py)

Aligns a source character sprite to the base idle-0 frame (87x130), cuts
swappable native-pixel parts for `eyes` (with brows), `mouth`, `blush`,
`ears`, and `tail`, crops each part to its tight opaque bounding box, enforces
binary alpha and zero 4-connected orphan pixels, and returns the cropped RGBA
array along with its `[anchor_x, anchor_y]` top-left coordinates on idle-0.

Usage (CLI):
    python art/tools/cut_parts.py \\
        --base G:/hz/codes/agy-mascot/art/source/big/idle-0.png \\
        --src art/source/a4/concept/pet_enjoy/px-1.png \\
        --slot eyes --out art/source/puppet/parts/eyes/happy_1.png
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, Optional, Sequence, Tuple

import numpy as np
from PIL import Image


# Default native-pixel regions on 87x130 idle-0 canvas (x0, y0, x1, y1), half-open.
DEFAULT_ALIGN_BOX = (20, 26, 68, 62)
DEFAULT_FACE_BOX = (27, 39, 61, 59)
DEFAULT_EYE_BAND = (27, 45, 61, 53)      # full eye + outer lash band (without brows)
DEFAULT_EYE_BROW_BAND = (27, 39, 61, 53) # eye band + anime eyebrows over bangs
DEFAULT_MOUTH_BAND = (37, 53, 52, 59)    # strictly below eyes (y>=53) and above chin outline (y>=59)
DEFAULT_BLUSH_BOXES = (
    (29, 51, 38, 56),                    # left cheek
    (50, 51, 60, 56),                    # right cheek
)


def is_hair(arr: np.ndarray) -> np.ndarray:
    """
    Identify lavender / purple / bright-pink hair pixels while excluding skin,
    blush, sclera, rose/amber iris, and dark ink outlines.

    Accepts (..., 3) RGB or (..., 4) RGBA uint8 arrays.
    """
    r = arr[..., 0].astype(np.int16)
    g = arr[..., 1].astype(np.int16)
    b = arr[..., 2].astype(np.int16)
    lum = (r * 3 + g * 6 + b) // 10
    lavender_purple = (b > r + 8) & (lum > 95)
    pink_highlight = (b > g + 35) & (b >= 200) & (r >= 180)
    mask = lavender_purple | pink_highlight
    if arr.shape[-1] == 4:
        mask = mask & (arr[..., 3] > 0)
    return mask


def is_blush_pixel(arr: np.ndarray) -> np.ndarray:
    """
    Identify rosy cheek-blush pixels (e.g. #fab4b7, #f292a6, #da8096, #ffccd6)
    while excluding flat skin (#feeae1, #f7d2cc), hair, sclera, and dark ink.
    """
    r = arr[..., 0].astype(np.int16)
    g = arr[..., 1].astype(np.int16)
    b = arr[..., 2].astype(np.int16)
    opaque = arr[..., 3] > 0 if arr.shape[-1] == 4 else np.ones(arr.shape[:2], dtype=bool)
    # Rosy warm pink: high red, clearly lower green/blue than skin, not purple hair
    rosy = (r >= 200) & ((r - g) >= 35) & (g >= 110) & (b >= 130) & (b <= r + 4)
    return opaque & rosy & (~is_hair(arr))


def shift_canvas(src: np.ndarray, target_h: int, target_w: int, dx: int, dy: int) -> np.ndarray:
    """Place `src` onto a transparent (target_h, target_w, 4) canvas shifted by (dx, dy)."""
    out = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    sh, sw = src.shape[:2]
    sx0 = max(0, -dx)
    sy0 = max(0, -dy)
    tx0 = max(0, dx)
    ty0 = max(0, dy)
    cw = min(sw - sx0, target_w - tx0)
    ch = min(sh - sy0, target_h - ty0)
    if cw > 0 and ch > 0:
        out[ty0 : ty0 + ch, tx0 : tx0 + cw] = src[sy0 : sy0 + ch, sx0 : sx0 + cw]
    return out


def align_to_base(
    base: np.ndarray,
    src: np.ndarray,
    align_box: Tuple[int, int, int, int] = DEFAULT_ALIGN_BOX,
    search_range: int = 4,
    base_shift: Tuple[int, int] = (0, 0),
) -> Tuple[np.ndarray, int, int, float]:
    """
    Find integer shift `(dx, dy)` in `[-search_range, +search_range]` around `base_shift`
    that best aligns `src` to `base` within `align_box` by matching hair/outline anchor
    pixels (ignoring interior eye/mouth changes).

    Returns `(aligned_src_on_base_canvas, best_dx, best_dy, best_score)`.
    """
    bh, bw = base.shape[:2]
    x0, y0, x1, y1 = align_box
    x0 = max(0, min(bw, x0))
    x1 = max(x0, min(bw, x1))
    y0 = max(0, min(bh, y0))
    y1 = max(y0, min(bh, y1))

    base_roi = base[y0:y1, x0:x1]
    base_opaque = base_roi[..., 3] > 0
    base_hair = is_hair(base_roi)
    base_lum = (
        base_roi[..., 0].astype(np.int16) * 3
        + base_roi[..., 1].astype(np.int16) * 6
        + base_roi[..., 2].astype(np.int16)
    ) // 10
    base_dark = base_opaque & (base_lum < 90)
    # Anchor mask: hair & dark outline pixels inside align_box (stable across face expressions)
    anchor_mask = base_hair | base_dark
    if not np.any(anchor_mask):
        anchor_mask = base_opaque

    best_score = -1e18
    best_dx, best_dy = base_shift
    bdx0, bdy0 = base_shift

    for dy in range(bdy0 - search_range, bdy0 + search_range + 1):
        for dx in range(bdx0 - search_range, bdx0 + search_range + 1):
            shifted = shift_canvas(src, bh, bw, dx, dy)
            s_roi = shifted[y0:y1, x0:x1]
            s_opaque = s_roi[..., 3] > 0
            # Color distance on anchor pixels + silhouette agreement
            diff = np.abs(base_roi[..., :3].astype(np.int32) - s_roi[..., :3].astype(np.int32)).sum(axis=-1)
            exact_anchor = np.sum(anchor_mask & s_opaque & (diff <= 30))
            close_anchor = np.sum(anchor_mask & s_opaque & (diff <= 90))
            alpha_mismatch = np.sum(base_opaque != s_opaque)
            # Small tie-breaker favoring smaller shifts
            penalty = 0.05 * (abs(dx - bdx0) + abs(dy - bdy0))
            score = float(exact_anchor) * 2.0 + float(close_anchor) * 0.5 - float(alpha_mismatch) * 1.0 - penalty
            if score > best_score:
                best_score = score
                best_dx, best_dy = dx, dy

    aligned = shift_canvas(src, bh, bw, best_dx, best_dy)
    return aligned, best_dx, best_dy, best_score


def remove_orphan_pixels(rgba: np.ndarray, max_passes: int = 3) -> np.ndarray:
    """
    Enforce binary alpha (0 or 255) and remove 4-connected orphan pixels
    (opaque pixels with 0 opaque 4-neighbors) so parts pass check.py with orphan_px=0.
    """
    out = rgba.copy()
    out[out[..., 3] < 128] = 0
    out[out[..., 3] >= 128, 3] = 255
    h, w = out.shape[:2]

    for _ in range(max_passes):
        a = out[..., 3] > 0
        if not np.any(a):
            break
        pad = np.pad(a, 1, mode="constant", constant_values=False)
        n4 = (
            pad[:-2, 1:-1].astype(np.int8)
            + pad[2:, 1:-1].astype(np.int8)
            + pad[1:-1, :-2].astype(np.int8)
            + pad[1:-1, 2:].astype(np.int8)
        )
        orphans = a & (n4 == 0)
        if not np.any(orphans):
            break
        out[orphans] = (0, 0, 0, 0)
    return out


def crop_to_opaque(rgba: np.ndarray, clean_orphans: bool = True) -> Tuple[np.ndarray, Tuple[int, int]]:
    """
    Crop an RGBA image to its tight opaque bounding box.
    Returns `(cropped_rgba, (anchor_x, anchor_y))`.
    """
    work = remove_orphan_pixels(rgba) if clean_orphans else rgba.copy()
    ys, xs = np.where(work[..., 3] > 0)
    if len(ys) == 0:
        raise ValueError("Cannot crop empty transparent part (0 opaque pixels)")
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    return work[y0:y1, x0:x1].copy(), (x0, y0)


def cut_face_slot(
    src_aligned: np.ndarray,
    base: np.ndarray,
    slot: str,
    window: Optional[Tuple[int, int, int, int]] = None,
    blush_boxes: Sequence[Tuple[int, int, int, int]] = DEFAULT_BLUSH_BOXES,
    clean_orphans: bool = True,
    keep_brows_over_hair: bool = False,
    brow_y_max: int = 45,
) -> Tuple[np.ndarray, Tuple[int, int]]:
    """
    Cut a facial part (`eyes`, `mouth`, or `blush`) from `src_aligned` (already aligned
    to `base` canvas coordinates), keeping only non-hair pixels inside the slot window
    so that `base`'s bangs and side hair locks remain completely untouched on overlay.

    For `eyes`:
      - Inside the non-hair face/eye region (`~is_hair(base)`), keeps `src_aligned` pixels
        (covering `base`'s default deadfish eyes and outer lashes cleanly).
      - When `keep_brows_over_hair=True`, also keeps dark eyebrow pixels drawn over `base`'s
        bangs (`y < brow_y_max`, `is_hair(base)`, `~is_hair(src_aligned)`, dark lum < 145).
    For `mouth`:
      Keeps non-hair pixels inside `window` (default `DEFAULT_MOUTH_BAND`) that differ
      from `base`.
    For `blush`:
      Keeps only rosy blush pixels (`is_blush_pixel`) inside `blush_boxes`.
    """
    bh, bw = base.shape[:2]
    if src_aligned.shape[:2] != (bh, bw):
        raise ValueError(f"src_aligned shape {src_aligned.shape[:2]} != base shape {(bh, bw)}")

    base_opaque = base[..., 3] > 0
    src_opaque = src_aligned[..., 3] > 0
    base_hair = is_hair(base)
    src_hair = is_hair(src_aligned)
    hair_either = base_hair | src_hair
    out = np.zeros((bh, bw, 4), dtype=np.uint8)

    if slot == "eyes":
        if window is not None:
            x0, y0, x1, y1 = window
        else:
            x0, y0, x1, y1 = DEFAULT_EYE_BROW_BAND if keep_brows_over_hair else DEFAULT_EYE_BAND
        roi_mask = np.zeros((bh, bw), dtype=bool)
        roi_mask[y0:y1, x0:x1] = True
        # Non-hair face/eye area on base: keep src pixels (allowing src side-hair to cover
        # base's outer dark lashes cleanly when eyes close or change shape)
        base_non_hair_eye = roi_mask & base_opaque & src_opaque & (~base_hair)
        # Protect cheek outline pixels at bottom corners if src put pure hair there,
        # while allowing outer lash area (y < 51) to be cleanly covered
        keep = base_non_hair_eye & (~(src_hair & (np.arange(bh)[:, None] >= 51)))
        if keep_brows_over_hair:
            src_lum = (
                src_aligned[..., 0].astype(np.int16) * 3
                + src_aligned[..., 1].astype(np.int16) * 6
                + src_aligned[..., 2].astype(np.int16)
            ) // 10
            brow_zone = roi_mask & (np.arange(bh)[:, None] < brow_y_max)
            brows = brow_zone & base_hair & src_opaque & (~src_hair) & (src_lum < 145)
            keep = keep | brows
        out[keep] = src_aligned[keep]
        out[keep, 3] = 255

    elif slot == "mouth":
        x0, y0, x1, y1 = window if window is not None else DEFAULT_MOUTH_BAND
        roi_mask = np.zeros((bh, bw), dtype=bool)
        roi_mask[y0:y1, x0:x1] = True
        src_rgb = src_aligned[..., :3].astype(np.int16)
        base_rgb = base[..., :3].astype(np.int16)
        diff = np.abs(src_rgb - base_rgb).sum(axis=-1)
        changed = roi_mask & base_opaque & src_opaque & (~hair_either) & (diff > 18)
        if np.any(changed):
            # Use tight bbox of changed mouth pixels with opaque non-hair skin backing
            # so thin diagonal pixel-art strokes (e.g. cat3 'ω' or pout '^') remain
            # 4-connected and are never pruned as orphan pixels.
            mys, mxs = np.where(changed)
            mx0, mx1 = int(mxs.min()), int(mxs.max()) + 1
            my0, my1 = int(mys.min()), int(mys.max()) + 1
            bbox_mask = np.zeros((bh, bw), dtype=bool)
            bbox_mask[my0:my1, mx0:mx1] = True
            keep = bbox_mask & base_opaque & src_opaque & (~hair_either)
        else:
            keep = changed
        out[keep] = src_aligned[keep]
        out[keep, 3] = 255

    elif slot == "blush":
        roi_mask = np.zeros((bh, bw), dtype=bool)
        if window is not None:
            x0, y0, x1, y1 = window
            roi_mask[y0:y1, x0:x1] = True
        else:
            for bx0, by0, bx1, by1 in blush_boxes:
                roi_mask[by0:by1, bx0:bx1] = True
        keep = roi_mask & base_opaque & is_blush_pixel(src_aligned) & (~hair_either)
        out[keep] = src_aligned[keep]
        out[keep, 3] = 255

    else:
        raise ValueError(f"Unsupported face slot: {slot!r} (expected 'eyes', 'mouth', or 'blush')")

    return crop_to_opaque(out, clean_orphans=clean_orphans)


def cut_bbox_slot(
    src_aligned: np.ndarray,
    bbox: Tuple[int, int, int, int],
    mask: Optional[np.ndarray] = None,
    clean_orphans: bool = True,
) -> Tuple[np.ndarray, Tuple[int, int]]:
    """
    Cut a non-face part (`ears` or `tail`) from `src_aligned` using an axis-aligned
    `bbox = (x0, y0, x1, y1)` and an optional full-canvas boolean `mask`.
    Returns `(cropped_rgba, (anchor_x, anchor_y))`.
    """
    h, w = src_aligned.shape[:2]
    x0, y0, x1, y1 = bbox
    x0 = max(0, min(w, x0))
    x1 = max(x0, min(w, x1))
    y0 = max(0, min(h, y0))
    y1 = max(y0, min(h, y1))

    out = np.zeros((h, w, 4), dtype=np.uint8)
    roi = np.zeros((h, w), dtype=bool)
    roi[y0:y1, x0:x1] = True
    keep = roi & (src_aligned[..., 3] > 0)
    if mask is not None:
        keep = keep & mask
    out[keep] = src_aligned[keep]
    out[keep, 3] = 255
    return crop_to_opaque(out, clean_orphans=clean_orphans)


def composite_part(canvas: np.ndarray, part: np.ndarray, anchor: Tuple[int, int]) -> np.ndarray:
    """Alpha-composite a binary-alpha `part` onto a copy of `canvas` at `(ax, ay)`."""
    out = canvas.copy()
    ch, cw = out.shape[:2]
    ph, pw = part.shape[:2]
    ax, ay = anchor
    px0 = max(0, -ax)
    py0 = max(0, -ay)
    tx0 = max(0, ax)
    ty0 = max(0, ay)
    w = min(pw - px0, cw - tx0)
    h = min(ph - py0, ch - ty0)
    if w > 0 and h > 0:
        sub_p = part[py0 : py0 + h, px0 : px0 + w]
        m = sub_p[..., 3] > 0
        dst = out[ty0 : ty0 + h, tx0 : tx0 + w]
        dst[m] = sub_p[m]
        out[ty0 : ty0 + h, tx0 : tx0 + w] = dst
    return out


def parse_box(text: str) -> Tuple[int, int, int, int]:
    parts = [int(v.strip()) for v in text.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError("Box must be 'x0,y0,x1,y1'")
    return parts[0], parts[1], parts[2], parts[3]


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Cut a layered pixel-puppet part aligned to base idle-0.")
    parser.add_argument("--base", type=Path, required=True, help="Path to base idle-0.png")
    parser.add_argument("--src", type=Path, required=True, help="Path to source sprite PNG")
    parser.add_argument("--slot", choices=("eyes", "mouth", "blush", "ears", "tail"), required=True)
    parser.add_argument("--out", type=Path, required=True, help="Output cropped PNG path")
    parser.add_argument("--window", type=parse_box, default=None, help="Optional crop box 'x0,y0,x1,y1'")
    parser.add_argument("--align-box", type=parse_box, default=DEFAULT_ALIGN_BOX)
    parser.add_argument("--search-range", type=int, default=4)
    parser.add_argument("--no-align", action="store_true", help="Skip alignment search (use dx=0, dy=0)")
    parser.add_argument("--brows", action="store_true", help="Preserve dark eyebrows drawn over bangs (eyes slot)")
    args = parser.parse_args(argv)

    base = np.array(Image.open(args.base).convert("RGBA"), dtype=np.uint8)
    src = np.array(Image.open(args.src).convert("RGBA"), dtype=np.uint8)

    if args.no_align:
        aligned = shift_canvas(src, base.shape[0], base.shape[1], 0, 0)
        dx, dy = 0, 0
    else:
        aligned, dx, dy, _ = align_to_base(base, src, align_box=args.align_box, search_range=args.search_range)

    if args.slot in ("eyes", "mouth", "blush"):
        part, anchor = cut_face_slot(
            aligned, base, args.slot, window=args.window, keep_brows_over_hair=args.brows
        )
    else:
        if args.window is None:
            parser.error(f"--window 'x0,y0,x1,y1' is required for slot {args.slot!r}")
        part, anchor = cut_bbox_slot(aligned, args.window)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(part, "RGBA").save(args.out)

    info: Dict[str, object] = {
        "slot": args.slot,
        "out": str(args.out),
        "size": [int(part.shape[1]), int(part.shape[0])],
        "anchor": [int(anchor[0]), int(anchor[1])],
        "align_shift": [int(dx), int(dy)],
    }
    print(json.dumps(info))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
