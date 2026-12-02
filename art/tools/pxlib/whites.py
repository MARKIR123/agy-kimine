"""
White-material cleanup (eyewhite, socks, shoes, white clothes/lace/sleeves) for pixel-art sprites.

Replaces warm skin/pink compression-bleed pixels (#feeae1, #f7d2cc, #fab4b7, etc.) inside
confirmed white-material regions with the closest tone in the sprite's white cloth scale
(#fdfaff pure white, #e8e0f6 pale lavender shadow, #ccc0e4 deeper lavender shadow) while
preserving existing lavender shadows and strictly protecting real skin (face, hands, exposed
thighs above the sock cuff). Ambiguous/borderline regions are annotated in `uncertain` ONLY
and are NEVER modified automatically.
"""

from collections import Counter, deque
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .eyewhite import (
    DEFAULT_EYE_WHITE_HEX,
    DEFAULT_EYE_WHITE_RGB,
    clean_eye_whites,
    rgb_to_hex,
)

ALL_WHITE_REGIONS: Tuple[str, ...] = ("eyewhite", "socks", "shoes", "clothes")

WHITE_PURE_RGB: Tuple[int, int, int] = (253, 250, 255)  # #fdfaff (luma ~251.4)
WHITE_SHADE_LIGHT_RGB: Tuple[int, int, int] = (232, 224, 246)  # #e8e0f6 (luma ~228.9)
WHITE_SHADE_DEEP_RGB: Tuple[int, int, int] = (204, 192, 228)  # #ccc0e4 (luma ~199.7)
DEFAULT_WHITE_SCALE: Tuple[Tuple[int, int, int], ...] = (
    WHITE_PURE_RGB,
    WHITE_SHADE_LIGHT_RGB,
    WHITE_SHADE_DEEP_RGB,
)


def _luma(c: Tuple[int, int, int]) -> float:
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def _is_dark_barrier(c: Tuple[int, int, int]) -> bool:
    r, g, b = c
    L = _luma(c)
    return L < 115.0 or (L < 130.0 and r < 140 and g < 125 and b < 175)


def _is_white_scale(c: Tuple[int, int, int]) -> bool:
    """True for pure white (#fdfaff) and cool pale-lavender cloth shadows (#e8e0f6, #ccc0e4)."""
    r, g, b = c
    if r >= 245 and g >= 244 and b >= 245:
        return True
    return (
        180 <= r <= 244
        and 175 <= g <= 240
        and 208 <= b <= 255
        and (b >= r + 4)
        and (b >= g + 8)
        and abs(r - g) <= 22
    )


def _is_skin_tone(c: Tuple[int, int, int]) -> bool:
    """True for warm peach/pink skin-bleed colors (#feeae1, #f7d2cc, #fab4b7, etc.)."""
    r, g, b = c
    if r >= 210 and g >= 165 and b >= 155 and (r - b) >= 14 and (r - g) <= 75 and (g - b) <= 35:
        return True
    return r >= 185 and g >= 145 and b >= 140 and (r - b) >= 15 and (r - g) <= 55 and (g - b) <= 25


def pick_closest_white_tone(
    c: Tuple[int, int, int],
    arr: np.ndarray,
    x: int,
    y: int,
    alpha: np.ndarray,
    white_scale: Sequence[Tuple[int, int, int]] = DEFAULT_WHITE_SCALE,
) -> Tuple[int, int, int]:
    """
    Pick the white-scale tone closest in luminance + local white-neighbor context.
    Preserves natural bright-white vs pale-lavender shading transitions while removing
    warm skin/pink tint.
    """
    h, w = arr.shape[:2]
    L = _luma(c)
    n_counts: Counter = Counter()
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dx == 0 and dy == 0:
                continue
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h and alpha[ny, nx]:
                nc = (int(arr[ny, nx, 0]), int(arr[ny, nx, 1]), int(arr[ny, nx, 2]))
                if _is_white_scale(nc):
                    nearest = min(white_scale, key=lambda wt: abs(_luma(nc) - _luma(wt)))
                    n_counts[nearest] += 1

    best_w = white_scale[0]
    best_cost = 1e9
    deep_tone = min(white_scale, key=_luma)
    for wt in white_scale:
        cost = abs(L - _luma(wt)) - 4.5 * n_counts[wt]
        # Bright peach (#feeae1, L~239) should map to pure white or light lavender, never deep shadow
        if L >= 232.0 and wt == deep_tone and len(white_scale) >= 3:
            cost += 30.0
        if cost < best_cost:
            best_cost = cost
            best_w = wt
    return best_w


def parse_regions(spec: str) -> Tuple[str, ...]:
    raw = [s.strip().lower() for s in spec.split(",") if s.strip()]
    if not raw or "all" in raw:
        return ALL_WHITE_REGIONS
    bad = [r for r in raw if r not in ALL_WHITE_REGIONS]
    if bad:
        raise ValueError(f"Unknown white region(s): {bad}; choose from {ALL_WHITE_REGIONS} or 'all'")
    return tuple(dict.fromkeys(raw))


def clean_whites(
    rgba: np.ndarray,
    regions: Iterable[str] = ALL_WHITE_REGIONS,
    eye_boxes: Optional[Sequence[Tuple[int, int, int, int]]] = None,
    white_rgb: Tuple[int, int, int] = DEFAULT_EYE_WHITE_RGB,
    white_scale: Optional[Sequence[Tuple[int, int, int]]] = None,
    preserve_eye_shadow: bool = True,
) -> Dict:
    """
    Clean warm skin/pink compression-bleed pixels inside confirmed white-material regions:
      - `eyewhite`: sclera regions (delegates to clean_eye_whites)
      - `socks`: white socks strictly below dark sock-cuff outline and above dark shoe top
      - `shoes`: enclosed white vamp/trim pixels inside the upper dark shoe arch
      - `clothes`: dark-outline-sealed white-dominant collar, sleeves, and skirt lace ruffle

    Real skin (face, hands, exposed thighs above sock cuffs) is strictly protected.
    Ambiguous/borderline components are recorded in `uncertain` ONLY and never modified.
    """
    reg_set = set(regions)
    arr = np.asarray(rgba, dtype=np.uint8)
    h, w = arr.shape[:2]
    alpha = arr[..., 3] >= 128
    out = arr.copy()

    scale = tuple(white_scale) if white_scale is not None else (
        white_rgb,
        WHITE_SHADE_LIGHT_RGB,
        WHITE_SHADE_DEEP_RGB,
    )
    white_hex = rgb_to_hex(white_rgb)
    scale_hex = [rgb_to_hex(c) for c in scale]

    changes: List[Dict] = []
    uncertain: List[Dict] = []
    by_region: Dict[str, int] = {r: 0 for r in ALL_WHITE_REGIONS}
    detected_eye_boxes: List[List[int]] = []
    preserved_eye_shadow_count = 0
    leg_box: Optional[List[int]] = None

    # 1. Eye-white region
    ew_res = clean_eye_whites(
        out,
        boxes=eye_boxes,
        white_rgb=white_rgb,
        preserve_shadow=preserve_eye_shadow,
    )
    detected_eye_boxes = ew_res["eye_boxes"]
    preserved_eye_shadow_count = ew_res["preserved_shadow_count"]
    if "eyewhite" in reg_set:
        out = ew_res["cleaned_rgba"]
        for chg in ew_res["changes"]:
            changes.append({
                "x": chg["x"],
                "y": chg["y"],
                "region": "eyewhite",
                "orig_hex": chg["orig_hex"],
                "new_hex": chg["new_hex"],
            })
            by_region["eyewhite"] += 1

    # Short-circuit for cropped eye-only puppet parts (no body/socks/clothes)
    if h <= 40 or not (reg_set & {"socks", "shoes", "clothes"}):
        return {
            "cleaned_rgba": out,
            "white_hex": white_hex,
            "white_scale_hex": scale_hex,
            "regions": tuple(r for r in ALL_WHITE_REGIONS if r in reg_set),
            "changed_count": len(changes),
            "by_region": by_region,
            "changes": changes,
            "uncertain_count": len(uncertain),
            "uncertain": uncertain,
            "eye_boxes": detected_eye_boxes,
            "preserved_eye_shadow_count": preserved_eye_shadow_count,
            "leg_box": leg_box,
        }

    # Body starts strictly below the face/chin
    face_bot = (max(b[3] for b in detected_eye_boxes) + 9) if detected_eye_boxes else int(h * 0.48)
    body_y0 = max(int(h * 0.46), min(int(h * 0.56), face_bot))

    dark_m = np.zeros((h, w), dtype=bool)
    white_m = np.zeros((h, w), dtype=bool)
    skin_m = np.zeros((h, w), dtype=bool)
    for y in range(body_y0, h):
        for x in range(w):
            if not alpha[y, x]:
                continue
            c = (int(out[y, x, 0]), int(out[y, x, 1]), int(out[y, x, 2]))
            if _is_dark_barrier(c):
                dark_m[y, x] = True
            elif _is_white_scale(c):
                white_m[y, x] = True
            elif _is_skin_tone(c):
                skin_m[y, x] = True
    light_m = white_m | skin_m

    # 2. Locate dark shoe blocks in bottom ~22% (works for standing, tilted, and side views)
    shoe_band_y0 = int(h * 0.78)
    vis_d = np.zeros((h, w), dtype=bool)
    shoe_comps: List[List[Tuple[int, int]]] = []
    min_shoe_px = max(12, int((w * h) / 450))
    for y in range(shoe_band_y0, h):
        for x in range(w):
            if not dark_m[y, x] or vis_d[y, x]:
                continue
            q = deque([(x, y)])
            vis_d[y, x] = True
            pts: List[Tuple[int, int]] = []
            while q:
                cx, cy = q.popleft()
                pts.append((cx, cy))
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < w and shoe_band_y0 <= ny < h and dark_m[ny, nx] and not vis_d[ny, nx]:
                        vis_d[ny, nx] = True
                        q.append((nx, ny))
            if len(pts) >= min_shoe_px:
                shoe_comps.append(pts)

    sock_mask = np.zeros((h, w), dtype=bool)
    shoe_white_mask = np.zeros((h, w), dtype=bool)
    thigh_protect_mask = np.zeros((h, w), dtype=bool)
    uncertain_mask = np.zeros((h, w), dtype=bool)
    uncertain_region: Dict[Tuple[int, int], str] = {}

    if shoe_comps:
        all_sx0 = max(0, min(p[0] for sc in shoe_comps for p in sc) - 6)
        all_sx1 = min(w, max(p[0] for sc in shoe_comps for p in sc) + 7)
        all_sy0 = max(body_y0, min(p[1] for sc in shoe_comps for p in sc) - 18)
        all_sy1 = min(h, max(p[1] for sc in shoe_comps for p in sc) + 3)
        leg_box = [all_sx0, all_sy0, all_sx1, all_sy1]

    for sc in shoe_comps:
        sx0 = min(p[0] for p in sc)
        sx1 = max(p[0] for p in sc)
        # Actual top row of the solid dark shoe body (first row in sc with >=half shoe-width dark pixels;
        # prevents vertical leg side outlines reaching shoe_band_y0 from shifting shoe vamp detection upward).
        row_counts = Counter(p[1] for p in sc)
        solid_rows = sorted(y for y, cnt in row_counts.items() if cnt >= max(4, (sx1 - sx0 + 1) // 2))
        sy0_shoe = solid_rows[0] if solid_rows else min(p[1] for p in sc)
        sy0 = max(body_y0, sy0_shoe - 1)  # bottom row of the sock right above the solid dark shoe

        # 2a. Enclosed white trim/vamp inside upper dark shoe arch
        for y in range(max(body_y0, sy0_shoe - 1), min(h, sy0_shoe + 4)):
            xs_d = [p[0] for p in sc if p[1] == y or p[1] == y + 1]
            if len(xs_d) < 4:
                continue
            lx0, lx1 = min(xs_d), max(xs_d)
            for x in range(lx0 + 1, lx1):
                if light_m[y, x]:
                    has_l = any(dark_m[y, xx] for xx in range(lx0, x))
                    has_r = any(dark_m[y, xx] for xx in range(x + 1, lx1 + 1))
                    has_d = any(dark_m[yy, x] for yy in range(y + 1, min(h, y + 4)))
                    if has_l and has_r and has_d:
                        shoe_white_mask[y, x] = True

        # 2b. Sock-cuff outline boundary per leg:
        # Must satisfy ALL 4 physical invariants to prevent ever leaking into bare thighs:
        #   (i) white sock pixels exist immediately above shoe top [sy0-6..sy0]
        #   (ii) horizontal dark cuff line at yc
        #   (iii) skin-dominant thigh strictly above yc [yc-4..yc-1]
        #   (iv) white sock rim immediately below yc [yc+1..yc+4] AND no bare-thigh pure-skin band inside [yc+1..sy0]
        leg_x0 = max(0, sx0 - 3)
        leg_x1 = min(w - 1, sx1 + 3)
        low_y0 = max(body_y0, sy0 - 6)
        low_w = int(white_m[low_y0:sy0 + 1, leg_x0:leg_x1 + 1].sum())
        low_s = int(skin_m[low_y0:sy0 + 1, leg_x0:leg_x1 + 1].sum())
        has_sock_above_shoe = low_w >= 6 and (low_w / max(1, low_w + low_s)) >= 0.32

        best_cuff_y: Optional[int] = None
        best_cuff_score = -1e9
        if has_sock_above_shoe:
            cuff_min = max(body_y0 + 4, sy0 - 15)
            cuff_max = max(cuff_min + 1, sy0 - 3)
            for yc in range(cuff_min, cuff_max):
                dark_cols = sum(
                    1 for x in range(leg_x0, leg_x1 + 1)
                    if dark_m[yc, x] or (yc > 0 and dark_m[yc - 1, x])
                )
                dark_row = sum(1 for x in range(leg_x0, leg_x1 + 1) if dark_m[yc, x])
                if dark_row < 4 and dark_cols < 6:
                    continue
                above_s = int(skin_m[max(body_y0, yc - 4):yc, leg_x0:leg_x1 + 1].sum())
                above_w = int(white_m[max(body_y0, yc - 4):yc, leg_x0:leg_x1 + 1].sum())
                above_s_rat = above_s / max(1, above_s + above_w)
                if above_s < 6 or above_s_rat < 0.55:
                    continue

                imm_y1 = min(sy0 + 1, yc + 5)
                imm_w = int(white_m[yc + 1:imm_y1, leg_x0:leg_x1 + 1].sum())
                imm_s = int(skin_m[yc + 1:imm_y1, leg_x0:leg_x1 + 1].sum())
                imm_w_rat = imm_w / max(1, imm_w + imm_s)
                below_w = int(white_m[yc + 1:sy0 + 1, leg_x0:leg_x1 + 1].sum())
                below_s = int(skin_m[yc + 1:sy0 + 1, leg_x0:leg_x1 + 1].sum())
                below_w_rat = below_w / max(1, below_w + below_s)
                if imm_w < 5 or imm_w_rat < 0.35 or below_w < 10 or below_w_rat < 0.35:
                    continue

                # Ensure no bare-thigh pure-skin band sits inside [yc+1..sy0]
                has_thigh_gap = False
                for yw in range(yc + 1, max(yc + 2, sy0 - 2)):
                    win_w = int(white_m[yw:yw + 3, leg_x0:leg_x1 + 1].sum())
                    win_s = int(skin_m[yw:yw + 3, leg_x0:leg_x1 + 1].sum())
                    if win_s >= 12 and win_w <= 2:
                        has_thigh_gap = True
                        break
                if has_thigh_gap:
                    continue

                score = dark_row * 2.5 + above_s_rat * 20.0 + imm_w_rat * 25.0 + below_w_rat * 15.0
                if score > best_cuff_score:
                    best_cuff_score = score
                    best_cuff_y = yc

        if best_cuff_y is not None:
            thigh_protect_mask[max(body_y0, best_cuff_y - 7):best_cuff_y, leg_x0:leg_x1 + 1] = True
            for y in range(best_cuff_y + 1, sy0 + 1):
                for x in range(leg_x0, leg_x1 + 1):
                    if light_m[y, x] and not shoe_white_mask[y, x]:
                        sock_mask[y, x] = True
        else:
            # No clear horizontal sock cuff (e.g. crouching cry or tilted dragged): protect thigh & only annotate if ambiguous
            thigh_protect_mask[max(body_y0, sy0 - 9):sy0, leg_x0:leg_x1 + 1] = True
            sub_w = int(white_m[max(body_y0, sy0 - 9):sy0, leg_x0:leg_x1 + 1].sum())
            sub_s = int(skin_m[max(body_y0, sy0 - 9):sy0, leg_x0:leg_x1 + 1].sum())
            if sub_w >= 8 and sub_s >= 4 and (sub_w / max(1, sub_w + sub_s)) >= 0.30:
                for y in range(max(body_y0, sy0 - 9), sy0):
                    for x in range(leg_x0, leg_x1 + 1):
                        if skin_m[y, x]:
                            uncertain_mask[y, x] = True
                            uncertain_region[(x, y)] = "socks"

    # 3. White clothes (collar, sleeves, skirt lace ruffle): dark-outline-sealed components
    sealed = dark_m.copy()
    for y in range(body_y0, h):
        for x in range(1, w - 1):
            if not sealed[y, x]:
                if dark_m[y, x - 1] and dark_m[y, x + 1]:
                    sealed[y, x] = True
                elif y > body_y0 and y + 1 < h and dark_m[y - 1, x] and dark_m[y + 1, x]:
                    sealed[y, x] = True

    clothes_passable = light_m & (~sealed) & (~thigh_protect_mask) & (~sock_mask) & (~shoe_white_mask)
    vis = np.zeros((h, w), dtype=bool)
    clothes_mask = np.zeros((h, w), dtype=bool)
    for y in range(body_y0, h):
        for x in range(w):
            if not clothes_passable[y, x] or vis[y, x]:
                continue
            q = deque([(x, y)])
            vis[y, x] = True
            pts = []
            while q:
                cx, cy = q.popleft()
                pts.append((cx, cy))
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < w and body_y0 <= ny < h and clothes_passable[ny, nx] and not vis[ny, nx]:
                        vis[ny, nx] = True
                        q.append((nx, ny))
            if len(pts) < 6:
                continue
            nw = sum(1 for px, py in pts if white_m[py, px])
            ns = sum(1 for px, py in pts if skin_m[py, px])
            if ns == 0:
                continue
            rat = nw / max(1, nw + ns)
            if rat >= 0.62:
                for px, py in pts:
                    clothes_mask[py, px] = True
            elif rat >= 0.35 and nw >= 8:
                for px, py in pts:
                    if skin_m[py, px]:
                        uncertain_mask[py, px] = True
                        uncertain_region[(px, py)] = "clothes"

    # Apply closest white-scale replacement on confirmed enabled regions
    for reg_name, rmask in (("socks", sock_mask), ("shoes", shoe_white_mask), ("clothes", clothes_mask)):
        if reg_name not in reg_set:
            continue
        ys, xs = np.where(rmask & skin_m)
        for y, x in zip(ys.tolist(), xs.tolist()):
            c = (int(out[y, x, 0]), int(out[y, x, 1]), int(out[y, x, 2]))
            new_c = pick_closest_white_tone(c, out, x, y, alpha, white_scale=scale)
            out[y, x, :3] = new_c
            out[y, x, 3] = 255
            changes.append({
                "x": x,
                "y": y,
                "region": reg_name,
                "orig_hex": rgb_to_hex(c),
                "new_hex": rgb_to_hex(new_c),
            })
            by_region[reg_name] += 1

    uy, ux = np.where(uncertain_mask)
    for y, x in zip(uy.tolist(), ux.tolist()):
        ureg = uncertain_region.get((x, y), "clothes")
        if ureg not in reg_set:
            continue
        c = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
        uncertain.append({
            "x": x,
            "y": y,
            "region": ureg,
            "orig_hex": rgb_to_hex(c),
        })

    return {
        "cleaned_rgba": out,
        "white_hex": white_hex,
        "white_scale_hex": scale_hex,
        "regions": tuple(r for r in ALL_WHITE_REGIONS if r in reg_set),
        "changed_count": len(changes),
        "by_region": by_region,
        "changes": changes,
        "uncertain_count": len(uncertain),
        "uncertain": uncertain,
        "eye_boxes": detected_eye_boxes,
        "preserved_eye_shadow_count": preserved_eye_shadow_count,
        "leg_box": leg_box,
    }


def _load_font(size: int) -> ImageFont.ImageFont:
    for fname in ("consola.ttf", "arial.ttf", "DejaVuSansMono.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(fname, size)
        except Exception:
            pass
    return ImageFont.load_default()


def render_whites_review(
    rows: Sequence[Tuple[str, np.ndarray, np.ndarray, Dict]],
    out_path: Path,
    scale: int = 8,
) -> None:
    """
    Render an 8x before/after comparison sheet for white-material cleanup:
    - Full-body frames show BOTH:
        Left pair: Eye (or upper clothes if closed/back) Before | After (8x)
        Right pair: Socks/Shoes (+ lower skirt) Before | After (8x, orange boxes = uncertain/untouched)
    - Cropped eye-only parts show: Eye Before | After (8x).
    """
    if not rows:
        return

    prepared = []
    for label, orig, cleaned, res in rows:
        h, w = orig.shape[:2]
        # Panel A: Eyes (or upper clothes if closed/back view)
        if res["eye_boxes"]:
            ex0 = max(0, min(b[0] for b in res["eye_boxes"]) - (4 if h <= 40 else 6))
            ey0 = max(0, min(b[1] for b in res["eye_boxes"]) - (3 if h <= 40 else 5))
            ex1 = min(w, max(b[2] for b in res["eye_boxes"]) + (4 if h <= 40 else 6))
            ey1 = min(h, max(b[3] for b in res["eye_boxes"]) + (3 if h <= 40 else 5))
            a_box = (ex0, ey0, ex1, ey1)
            a_tag = "Eyes"
        elif h <= 40:
            a_box = (0, 0, w, h)
            a_tag = "Eyes"
        else:
            # Closed-eye / back-view: show collar/sleeves/skirt band
            a_box = (max(0, w // 2 - 26), int(h * 0.48), min(w, w // 2 + 26), int(h * 0.82))
            a_tag = "Clothes"

        # Panel B: Socks & Shoes (for full-body frames)
        if h > 40:
            if res["leg_box"]:
                lx0, ly0, lx1, ly1 = res["leg_box"]
                # Include lower skirt edge & full socks+shoes
                ly0 = max(int(h * 0.68), ly0 - 4)
                ly1 = h
                b_box: Optional[Tuple[int, int, int, int]] = (lx0, ly0, lx1, ly1)
            else:
                b_box = (max(0, w // 2 - 24), int(h * 0.72), min(w, w // 2 + 24), h)
        else:
            b_box = None

        prepared.append((label, orig, cleaned, res, a_box, a_tag, b_box))

    # Normalize column widths across rows
    max_aw = max((p[4][2] - p[4][0]) for p in prepared) * scale
    has_b = any(p[6] is not None for p in prepared)
    max_bw = (max((p[6][2] - p[6][0]) for p in prepared if p[6] is not None) * scale) if has_b else 0

    pad = 16
    mid_gap = 28
    lbl_h = 22
    hdr_h = 40
    row_heights = []
    for _, _, _, _, a_box, _, b_box in prepared:
        ah = (a_box[3] - a_box[1]) * scale
        bh = ((b_box[3] - b_box[1]) * scale) if b_box is not None else 0
        row_heights.append(max(ah, bh) + lbl_h + 14)

    total_w = pad + max_aw * 2 + pad + ((mid_gap + max_bw * 2 + pad) if has_b else 0) + pad
    total_h = hdr_h + sum(row_heights) + pad

    sheet = Image.new("RGBA", (total_w, total_h), (236, 239, 246, 255))
    draw = ImageDraw.Draw(sheet)
    f_hdr = _load_font(16)
    f_lbl = _load_font(13)

    draw.rectangle([0, 0, total_w, hdr_h], fill=(27, 20, 46, 255))
    total_chg = sum(p[3]["changed_count"] for p in prepared)
    total_unc = sum(p[3]["uncertain_count"] for p in prepared)
    draw.text(
        (pad, 10),
        f"Whites Cleanup ({scale}x) | {len(prepared)} frames | changed={total_chg} px | uncertain(orange)={total_unc} px | L:Orig R:Clean",
        fill=(253, 250, 255, 255),
        font=f_hdr,
    )

    bg_col = (248, 250, 254, 255)
    bdr_col = (176, 182, 204, 255)
    y_cur = hdr_h + 8

    for (label, orig, cleaned, res, a_box, a_tag, b_box), rh in zip(prepared, row_heights):
        br = res["by_region"]
        info = (
            f"{label}   eye={br['eyewhite']}  socks={br['socks']}  shoes={br['shoes']}  "
            f"clothes={br['clothes']}  unc={res['uncertain_count']}   [{a_tag} | Socks/Shoes]"
        )
        draw.text((pad, y_cur + 2), info, fill=(28, 32, 48, 255), font=f_lbl)
        cy = y_cur + lbl_h

        # Draw Panel A pair (Before | After)
        ax0, ay0, ax1, ay1 = a_box
        aw, ah = (ax1 - ax0) * scale, (ay1 - ay0) * scale
        for ci, src_arr in enumerate((orig, cleaned)):
            px0 = pad + ci * (max_aw + pad)
            crop_im = Image.fromarray(src_arr[ay0:ay1, ax0:ax1]).resize((aw, ah), Image.Resampling.NEAREST)
            cell = Image.new("RGBA", (aw, ah), bg_col)
            cell.alpha_composite(crop_im, (0, 0))
            sheet.alpha_composite(cell, (px0, cy))
            draw.rectangle([px0, cy, px0 + aw - 1, cy + ah - 1], outline=bdr_col, width=2)

        # Draw Panel B pair (Socks & Shoes Before | After with orange uncertain markers)
        if b_box is not None:
            bx0, by0, bx1, by1 = b_box
            bw, bh = (bx1 - bx0) * scale, (by1 - by0) * scale
            b_start_x = pad + max_aw * 2 + pad + mid_gap
            for ci, src_arr in enumerate((orig, cleaned)):
                px0 = b_start_x + ci * (max_bw + pad)
                crop_im = Image.fromarray(src_arr[by0:by1, bx0:bx1]).resize((bw, bh), Image.Resampling.NEAREST)
                cell = Image.new("RGBA", (bw, bh), bg_col)
                cell.alpha_composite(crop_im, (0, 0))
                sheet.alpha_composite(cell, (px0, cy))
                draw.rectangle([px0, cy, px0 + bw - 1, cy + bh - 1], outline=bdr_col, width=2)
                if ci == 1 and res["uncertain"]:
                    for u in res["uncertain"]:
                        if bx0 <= u["x"] < bx1 and by0 <= u["y"] < by1:
                            ux = px0 + (u["x"] - bx0) * scale
                            uy = cy + (u["y"] - by0) * scale
                            draw.rectangle([ux, uy, ux + scale - 1, uy + scale - 1], outline=(245, 130, 24, 255), width=2)

        y_cur += rh

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(out_path)
