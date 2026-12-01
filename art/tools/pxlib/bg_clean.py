"""Background removal (with 1px doorway barrier), orphan cleanup, and canvas alignment."""

from collections import deque
from typing import Dict, Tuple

import numpy as np
from PIL import Image


def remove_white_background(native_rgb: np.ndarray) -> np.ndarray:
    """
    Remove flat pure/near-white background via:
      1. Border-seeded 4-connected flood-fill of near-white pixels guarded by a
         1px doorway pinch barrier (`pinch_v` / `pinch_h`) so interior white
         socks, sleeves, ruffles, sclera, and fangs are NEVER eaten through a
         1px gap in the dark outline.
      2. 1px near-white JPEG fringe cleanup touching background.
      3. Secondary enclosed pure-white hole detection strictly inside outer hair
         loops bordered primarily by dark outlines.
    """
    h, w = native_rgb.shape[:2]
    r = native_rgb[..., 0].astype(np.int16)
    g = native_rgb[..., 1].astype(np.int16)
    b = native_rgb[..., 2].astype(np.int16)
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    chroma = maxc - minc

    is_bg_cand = (minc >= 235) & (chroma <= 16)

    # 1px doorway barrier prevents flood-fill leaking into white socks/sleeves/ruffles
    fg_raw = ~is_bg_cand
    pad_fg = np.pad(fg_raw, 1, mode="constant", constant_values=False)
    pinch_v = pad_fg[:-2, 1:-1] & pad_fg[2:, 1:-1]
    pinch_h = pad_fg[1:-1, :-2] & pad_fg[1:-1, 2:]
    flood_allowed = is_bg_cand & (~pinch_v) & (~pinch_h)

    bg = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if flood_allowed[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if flood_allowed[y, x] and not bg[y, x]:
                bg[y, x] = True
                q.append((x, y))

    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h and not bg[ny, nx] and flood_allowed[ny, nx]:
                bg[ny, nx] = True
                q.append((nx, ny))

    pad_bg = np.pad(bg, 1, mode="constant", constant_values=True)
    touches_bg = pad_bg[:-2, 1:-1] | pad_bg[2:, 1:-1] | pad_bg[1:-1, :-2] | pad_bg[1:-1, 2:]
    fringe = (~bg) & touches_bg & (~pinch_v) & (~pinch_h) & (minc >= 228) & (chroma <= 16)
    bg |= fringe

    # Enclosed pure-white background holes inside outer hair loops only
    pure_white = (~bg) & (r >= 251) & (g >= 251) & (b >= 251) & (chroma <= 3)
    vis = np.zeros((h, w), dtype=bool)
    fg_ys, fg_xs = np.where(~bg)
    if len(fg_ys) > 0:
        fy0, fy1 = int(fg_ys.min()), int(fg_ys.max())
        fh = max(1, fy1 - fy0 + 1)
        fx0, fx1 = int(fg_xs.min()), int(fg_xs.max())
        fw = max(1, fx1 - fx0 + 1)
    else:
        fy0, fh, fx0, fw = 0, h, 0, w

    dark_outline = (~bg) & (maxc <= 95)

    for y in range(h):
        for x in range(w):
            if not pure_white[y, x] or vis[y, x]:
                continue
            comp = []
            cq = deque([(x, y)])
            vis[y, x] = True
            while cq:
                px, py = cq.popleft()
                comp.append((px, py))
                for nx, ny in ((px - 1, py), (px + 1, py), (px, py - 1), (px, py + 1)):
                    if 0 <= nx < w and 0 <= ny < h and pure_white[ny, nx] and not vis[ny, nx]:
                        vis[ny, nx] = True
                        cq.append((nx, ny))
            cxs = [p[0] for p in comp]
            cys = [p[1] for p in comp]
            rel_y = (np.mean(cys) - fy0) / fh
            rel_x = (np.mean(cxs) - fx0) / fw
            in_outer_hair_or_tail = (rel_x < 0.26 or rel_x > 0.74) and (0.28 <= rel_y <= 0.90)
            if not in_outer_hair_or_tail:
                continue
            comp_set = set(comp)
            border_total = 0
            border_dark = 0
            for px, py in comp:
                for nx, ny in ((px - 1, py), (px + 1, py), (px, py - 1), (px, py + 1)):
                    if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in comp_set:
                        border_total += 1
                        if dark_outline[ny, nx] or bg[ny, nx]:
                            border_dark += 1
            if (border_dark / max(1, border_total)) >= 0.65 and len(comp) >= 2:
                for px, py in comp:
                    bg[py, px] = True

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[..., :3] = native_rgb
    rgba[~bg, 3] = 255
    return rgba


def keep_main_component_and_strip_orphans(mask: np.ndarray, max_passes: int = 3) -> np.ndarray:
    """Keep largest 8-connected component and iteratively prune 4-connected orphan pixels."""
    out = mask.astype(bool).copy()
    h, w = out.shape
    vis = np.zeros((h, w), dtype=bool)
    comps = []
    for y in range(h):
        for x in range(w):
            if out[y, x] and not vis[y, x]:
                comp = []
                q = deque([(x, y)])
                vis[y, x] = True
                while q:
                    cx, cy = q.popleft()
                    comp.append((cx, cy))
                    for dx in (-1, 0, 1):
                        for dy in (-1, 0, 1):
                            if dx == 0 and dy == 0:
                                continue
                            nx, ny = cx + dx, cy + dy
                            if 0 <= nx < w and 0 <= ny < h and out[ny, nx] and not vis[ny, nx]:
                                vis[ny, nx] = True
                                q.append((nx, ny))
                comps.append(comp)
    if len(comps) > 1:
        comps.sort(key=len, reverse=True)
        for small in comps[1:]:
            for sx, sy in small:
                out[sy, sx] = False

    for _ in range(max_passes):
        pad = np.pad(out, 1, mode="constant", constant_values=False)
        n4 = (
            pad[:-2, 1:-1].astype(np.int8)
            + pad[2:, 1:-1].astype(np.int8)
            + pad[1:-1, :-2].astype(np.int8)
            + pad[1:-1, 2:].astype(np.int8)
        )
        orph = out & (n4 == 0)
        if not np.any(orph):
            break
        out[orph] = False
    return out


def clean_orphans_and_align(
    rgba: np.ndarray,
    target_h: int = 130,
    baseline_y: int = 129,
    min_w: int = 87,
    keep_main_component: bool = True,
) -> np.ndarray:
    """
    Enforce binary alpha (0/255), optionally keep largest 8-connected component,
    prune 4-connected orphan pixels, tight-crop, and bottom-center on a canvas
    aligned to `baseline_y`.
    """
    out = rgba.copy()
    out[out[..., 3] < 128] = 0
    out[out[..., 3] >= 128, 3] = 255

    alpha = out[..., 3] > 0
    if keep_main_component:
        clean_a = keep_main_component_and_strip_orphans(alpha)
    else:
        clean_a = alpha.copy()
        for _ in range(3):
            pad = np.pad(clean_a, 1, mode="constant", constant_values=False)
            n4 = (
                pad[:-2, 1:-1].astype(np.int8)
                + pad[2:, 1:-1].astype(np.int8)
                + pad[1:-1, :-2].astype(np.int8)
                + pad[1:-1, 2:].astype(np.int8)
            )
            orph = clean_a & (n4 == 0)
            if not np.any(orph):
                break
            clean_a[orph] = False

    out[~clean_a] = (0, 0, 0, 0)
    ys, xs = np.where(out[..., 3] > 0)
    if len(ys) == 0:
        return np.zeros((target_h, min_w, 4), dtype=np.uint8)

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    crop = out[y0:y1, x0:x1]
    ch, cw = crop.shape[:2]

    canvas_w = max(min_w, cw)
    canvas_h = max(target_h, ch + 1)
    bl = baseline_y if canvas_h == target_h else canvas_h - 1
    canvas = np.zeros((canvas_h, canvas_w, 4), dtype=np.uint8)
    ox = (canvas_w - cw) // 2
    oy = bl - ch + 1
    if oy < 0:
        canvas_h = ch + 1
        canvas = np.zeros((canvas_h, canvas_w, 4), dtype=np.uint8)
        oy = 1
    canvas[oy : oy + ch, ox : ox + cw] = crop
    return canvas


def is_shelf_or_floor_bg(rgb: Tuple[int, int, int], x: int, y: int, w: int, h: int) -> bool:
    """
    Detect residual warm wood shelf / beige wall / reddish-tan floor pixels trapped
    in pockets around the back-view hair curls, ears, ahoge, and leg gap in BV1jdyyzUEsb.
    """
    r, g, b = int(rgb[0]), int(rgb[1]), int(rgb[2])
    is_wood_beige = (r >= 175) and (g >= 130) and (r - b >= 32) and (g - b >= 12) and (r - g <= 65)
    is_wood_brown = (r > b + 14) and (r <= 190) and (g <= 150) and (b <= 125)
    is_dusty_shelf = (
        (145 <= r <= 215)
        and (130 <= g <= 195)
        and (135 <= b <= 200)
        and (abs(r - b) <= 24)
        and (r - g >= 6)
    )

    in_gold_zone = (int(w * 0.18) <= x <= int(w * 0.80)) and (int(h * 0.62) <= y <= int(h * 0.80))
    if in_gold_zone and r >= 205 and g >= 165 and b <= 135:
        return False

    in_legs_y = y >= int(h * 0.80)
    in_leg_gap_x = int(w * 0.45) <= x <= int(w * 0.55)
    if in_legs_y:
        if in_leg_gap_x and (
            is_wood_beige or is_wood_brown or is_dusty_shelf or (r >= 190 and g >= 120 and b <= 165)
        ):
            return True
        return False

    in_outer_hair_or_top = (
        y <= int(h * 0.22)
        or x <= int(w * 0.24)
        or x >= int(w * 0.76)
    )
    if in_outer_hair_or_top and (is_wood_beige or is_wood_brown or is_dusty_shelf):
        return True
    if (int(w * 0.74) <= x <= int(w * 0.92)) and (int(h * 0.64) <= y <= int(h * 0.79)):
        if is_wood_beige or is_wood_brown or is_dusty_shelf:
            return True
    return False


def clean_native_sulk_mask(ds_rgb: Image.Image, fg_mask: np.ndarray) -> Tuple[np.ndarray, Dict[str, int]]:
    """
    Surgically strip residual enclosed shelf/floor background pixels from a SAM3
    native back-view mask while preserving 100% of character pixels.
    """
    ys, xs = np.where(fg_mask)
    if len(ys) == 0:
        return fg_mask.copy(), {"shelf_bg_removed": 0, "leg_gap_removed": 0, "outer_notch_removed": 0}
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    bw, bh = x1 - x0, y1 - y0
    px = ds_rgb.load()
    mask = fg_mask.copy()
    stats = {"shelf_bg_removed": 0, "leg_gap_removed": 0, "outer_notch_removed": 0}

    for y in range(y0, y1):
        ly = y - y0
        for x in range(x0, x1):
            if not mask[y, x]:
                continue
            lx = x - x0
            if is_shelf_or_floor_bg(px[x, y], lx, ly, bw, bh):
                mask[y, x] = False
                if ly >= int(bh * 0.80):
                    stats["leg_gap_removed"] += 1
                else:
                    stats["shelf_bg_removed"] += 1

    for y in range(y0 + int(bh * 0.27), y0 + int(bh * 0.37)):
        for x in range(x0 + int(bw * 0.08), x0 + int(bw * 0.23)):
            if not mask[y, x]:
                continue
            r, g, b = px[x, y]
            if (r - b >= 14) and (r > g + 12) and (r <= 190):
                mask[y, x] = False
                stats["outer_notch_removed"] += 1

    for y in range(y0 + 6, y0 + 13):
        for x in range(x0 + int(bw * 0.50), x0 + int(bw * 0.68)):
            if not mask[y, x]:
                continue
            r, g, b = px[x, y]
            if (r - b >= 15) and (r > 70):
                mask[y, x] = False
                stats["outer_notch_removed"] += 1

    mask = keep_main_component_and_strip_orphans(mask)
    return mask, stats
