"""
Read-only eye-white (sclera) detection and cleanup for pixel-art character sprites.

Detects each open eye (heterochromia rose-pink left iris + amber-gold right iris,
or explicit --box ROIs), isolates the sclera cavity without leaking into face skin
or damaging iris/pupil/specular highlights/cyan tears, preserves a neat 1px
horizontally continuous upper-lash lavender shadow band when present, and replaces
compression-bleed contamination (skin/pink/scattered dots) with pure eye white
(#fdfaff, the brightest color in idle-0.png).
"""

from collections import deque
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .palette import load_palette

DEFAULT_EYE_WHITE_HEX = "#fdfaff"
DEFAULT_EYE_WHITE_RGB: Tuple[int, int, int] = (253, 250, 255)


def rgb_to_hex(rgb: Tuple[int, int, int]) -> str:
    return f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"


def hex_to_rgb(hx: str) -> Tuple[int, int, int]:
    h = hx.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def resolve_eye_white_rgb(ref_path: Optional[Path] = None, white_hex: Optional[str] = None) -> Tuple[int, int, int]:
    """Return eye-white RGB: explicit hex > brightest color in ref sprite > #fdfaff."""
    if white_hex:
        return hex_to_rgb(white_hex)
    if ref_path is not None and ref_path.exists():
        pal = load_palette(ref_path)
        if len(pal) > 0:
            best = max(pal.tolist() if hasattr(pal, "tolist") else pal, key=lambda c: int(c[0]) + int(c[1]) + int(c[2]))
            return (int(best[0]), int(best[1]), int(best[2]))
    return DEFAULT_EYE_WHITE_RGB


def _luma(c: Tuple[int, int, int]) -> float:
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def _is_dark_outline(c: Tuple[int, int, int]) -> bool:
    r, g, b = c
    L = _luma(c)
    return L < 105.0 or (L < 120.0 and r < 130 and g < 115 and b < 165)


def _is_rose_iris(c: Tuple[int, int, int]) -> bool:
    """Rose-pink left iris shades; requires R - B >= 20 so pink/lavender hair never matches."""
    r, g, b = c
    if r >= 100 and (r - g) >= 45 and (r - b) >= 20 and g <= 160 and b >= 40:
        return True
    if r >= 220 and (r - g) >= 60 and (r - b) >= 25 and (b - g) >= 18:
        return True
    return False


def _is_rose_glow(c: Tuple[int, int, int]) -> bool:
    """Soft coral-pink lower iris glow (#fab4b7, #ffccd6, #da8096); protected only when connected to rose iris."""
    r, g, b = c
    return r >= 210 and g <= 212 and b >= 140 and (r - g) >= 35 and (r - b) >= 25


def _is_gold_iris(c: Tuple[int, int, int]) -> bool:
    """Amber-gold right iris shades."""
    r, g, b = c
    return r >= 135 and g >= 75 and r >= g and (g - b) >= 30 and (r - b) >= 75


def _is_tear_blue(c: Tuple[int, int, int]) -> bool:
    """Cyan/sky-blue tears (#c3edfb, #c4edfb, etc.)."""
    r, g, b = c
    return b >= 200 and g >= 185 and (b - r) >= 25


def _is_eye_white(c: Tuple[int, int, int]) -> bool:
    r, g, b = c
    return r >= 245 and g >= 244 and b >= 245


def _is_shadow_color(c: Tuple[int, int, int]) -> bool:
    """Pale cool lavender-gray upper-lash shadow (#e8e0f6, #ccc0e4, #ddd4ff)."""
    r, g, b = c
    return (
        180 <= r <= 242
        and 175 <= g <= 238
        and 210 <= b <= 255
        and (b >= r + 6)
        and (b >= g + 10)
        and abs(r - g) <= 22
    )


def _is_hair_color(c: Tuple[int, int, int]) -> bool:
    """Saturated purple/pink hair (never matches white, tears, or pale lavender eye shadow)."""
    r, g, b = c
    if _is_eye_white(c) or _is_tear_blue(c) or _is_shadow_color(c):
        return False
    return b >= 200 and (b - g) >= 36


def _find_components_8(mask: np.ndarray) -> List[List[Tuple[int, int]]]:
    h, w = mask.shape
    vis = np.zeros((h, w), dtype=bool)
    comps: List[List[Tuple[int, int]]] = []
    for y in range(h):
        for x in range(w):
            if not mask[y, x] or vis[y, x]:
                continue
            q = deque([(x, y)])
            vis[y, x] = True
            pts: List[Tuple[int, int]] = []
            while q:
                cx, cy = q.popleft()
                pts.append((cx, cy))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < w and 0 <= ny < h and mask[ny, nx] and not vis[ny, nx]:
                            vis[ny, nx] = True
                            q.append((nx, ny))
            comps.append(pts)
    return comps


def _cross(o: Tuple[int, int], a: Tuple[int, int], b: Tuple[int, int]) -> int:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def _convex_hull(pts: Sequence[Tuple[int, int]]) -> List[Tuple[int, int]]:
    uniq = sorted(set(pts))
    if len(uniq) <= 2:
        return uniq
    lower: List[Tuple[int, int]] = []
    for p in uniq:
        while len(lower) >= 2 and _cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper: List[Tuple[int, int]] = []
    for p in reversed(uniq):
        while len(upper) >= 2 and _cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def _point_in_convex_poly(x: int, y: int, poly: Sequence[Tuple[int, int]]) -> bool:
    if len(poly) < 3:
        return False
    n = len(poly)
    for i in range(n):
        if _cross(poly[i], poly[(i + 1) % n], (x, y)) < 0:
            return False
    return True


def locate_eye_pair(
    rgba: np.ndarray,
    boxes: Optional[Sequence[Tuple[int, int, int, int]]] = None,
) -> Optional[Tuple[List[Tuple[int, int]], List[Tuple[int, int]]]]:
    """
    Locate the heterochromia (left rose-pink, right amber-gold) iris pixel clusters.
    When `boxes` is provided (1 box covering both eyes or 2 boxes for individual eyes),
    iris search is restricted to those boxes.
    """
    arr = np.asarray(rgba, dtype=np.uint8)
    h, w = arr.shape[:2]
    alpha = arr[..., 3] >= 128

    if boxes:
        roi_mask = np.zeros((h, w), dtype=bool)
        for x0, y0, x1, y1 in boxes:
            roi_mask[max(0, y0):min(h, y1), max(0, x0):min(w, x1)] = True
    elif h <= 40:
        roi_mask = np.ones((h, w), dtype=bool)
    else:
        roi_mask = np.zeros((h, w), dtype=bool)
        # Full-body face eye band (strictly above collar/bow at y >= 0.51*H, below hairpin)
        roi_mask[int(h * 0.26):int(h * 0.50), int(w * 0.20):int(w * 0.86)] = True

    rose_m = np.zeros((h, w), dtype=bool)
    gold_m = np.zeros((h, w), dtype=bool)
    dark_m = np.zeros((h, w), dtype=bool)
    white_m = np.zeros((h, w), dtype=bool)

    ys, xs = np.where(alpha & roi_mask)
    for y, x in zip(ys.tolist(), xs.tolist()):
        c = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
        if _is_rose_iris(c):
            rose_m[y, x] = True
        elif _is_gold_iris(c):
            gold_m[y, x] = True
        elif _is_dark_outline(c):
            dark_m[y, x] = True
        elif _is_eye_white(c):
            white_m[y, x] = True

    r_comps = [c for c in _find_components_8(rose_m) if len(c) >= 2]
    g_comps = [c for c in _find_components_8(gold_m) if len(c) >= 2]

    best: Optional[Tuple[List[Tuple[int, int]], List[Tuple[int, int]]]] = None
    best_score = -1e9
    for rc in r_comps:
        rcx = sum(p[0] for p in rc) / len(rc)
        rcy = sum(p[1] for p in rc) / len(rc)
        rx0, rx1 = min(p[0] for p in rc), max(p[0] for p in rc)
        ry0, ry1 = min(p[1] for p in rc), max(p[1] for p in rc)
        if not dark_m[max(0, ry0 - 6):min(h, ry1 + 3), max(0, rx0 - 5):min(w, rx1 + 6)].any():
            continue
        for gc in g_comps:
            gcx = sum(p[0] for p in gc) / len(gc)
            gcy = sum(p[1] for p in gc) / len(gc)
            dx = gcx - rcx
            dy = abs(gcy - rcy)
            if not (4.0 <= dx <= 34.0 and dy <= 5.0):
                continue
            gx0, gx1 = min(p[0] for p in gc), max(p[0] for p in gc)
            gy0, gy1 = min(p[1] for p in gc), max(p[1] for p in gc)
            if not dark_m[max(0, gy0 - 6):min(h, gy1 + 3), max(0, gx0 - 5):min(w, gx1 + 6)].any():
                continue
            # Require at least some white sclera near the eyes unless user explicitly passed --box
            if not boxes and h > 40:
                has_rw = white_m[max(0, ry0 - 4):min(h, ry1 + 4), max(0, rx0 - 6):min(w, rx1 + 7)].any()
                has_gw = white_m[max(0, gy0 - 4):min(h, gy1 + 4), max(0, gx0 - 6):min(w, gx1 + 7)].any()
                if not (has_rw and has_gw):
                    continue
            score = min(len(rc), len(gc)) * 10.0 + (len(rc) + len(gc)) - dy * 8.0
            if score > best_score:
                best_score = score
                best = (rc, gc)
    return best


def locate_single_side_eye(
    rgba: np.ndarray,
    boxes: Optional[Sequence[Tuple[int, int, int, int]]] = None,
) -> Optional[Tuple[str, List[Tuple[int, int]]]]:
    """Fallback for side-profile sprites showing a single open eye (rose or gold iris + dark lash + white sclera)."""
    arr = np.asarray(rgba, dtype=np.uint8)
    h, w = arr.shape[:2]
    alpha = arr[..., 3] >= 128
    if boxes:
        roi_mask = np.zeros((h, w), dtype=bool)
        for x0, y0, x1, y1 in boxes:
            roi_mask[max(0, y0):min(h, y1), max(0, x0):min(w, x1)] = True
    elif h <= 40:
        return None
    else:
        roi_mask = np.zeros((h, w), dtype=bool)
        roi_mask[int(h * 0.28):int(h * 0.48), int(w * 0.20):int(w * 0.86)] = True

    rose_m = np.zeros((h, w), dtype=bool)
    gold_m = np.zeros((h, w), dtype=bool)
    dark_m = np.zeros((h, w), dtype=bool)
    white_m = np.zeros((h, w), dtype=bool)
    ys, xs = np.where(alpha & roi_mask)
    for y, x in zip(ys.tolist(), xs.tolist()):
        c = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
        if _is_rose_iris(c):
            rose_m[y, x] = True
        elif _is_gold_iris(c):
            gold_m[y, x] = True
        elif _is_dark_outline(c):
            dark_m[y, x] = True
        elif _is_eye_white(c):
            white_m[y, x] = True

    best: Optional[Tuple[str, List[Tuple[int, int]]]] = None
    best_score = 0
    for side, mask in (("left", rose_m), ("right", gold_m)):
        for comp in _find_components_8(mask):
            if len(comp) < 6:
                continue
            x0, x1 = min(p[0] for p in comp), max(p[0] for p in comp)
            y0, y1 = min(p[1] for p in comp), max(p[1] for p in comp)
            cy = (y0 + y1) / 2.0
            if not boxes and cy > h * 0.42:
                continue
            # Side-profile eye must have white sclera BESIDE the iris on the same rows [y0..y1] and dark lash nearby
            nd = int(dark_m[max(0, y0 - 3):min(h, y1 + 1), max(0, x0 - 3):min(w, x1 + 4)].sum())
            nw_side = int(white_m[y0:min(h, y1 + 1), max(0, x0 - 5):min(w, x1 + 6)].sum())
            if nd >= 3 and nw_side >= 5 and len(comp) + nw_side > best_score:
                best_score = len(comp) + nw_side
                best = (side, comp)
    return best


def clean_eye_whites(
    rgba: np.ndarray,
    boxes: Optional[Sequence[Tuple[int, int, int, int]]] = None,
    white_rgb: Tuple[int, int, int] = DEFAULT_EYE_WHITE_RGB,
    preserve_shadow: bool = True,
) -> Dict:
    """
    Detect eye-white regions and replace compression-bleed contamination with `white_rgb`.
    Never modifies the input array; returns a dict with:
      - `cleaned_rgba`: cleaned copy of input array
      - `white_hex`: target eye-white hex string
      - `eyes_found`: 0 or 2
      - `eye_boxes`: list of [x0, y0, x1, y1] for detected eyes
      - `changed_count`: number of modified pixels
      - `changes`: list of dicts {x, y, side, orig_hex, new_hex}
      - `preserved_shadow_count`: number of preserved upper-lash shadow pixels
      - `preserved_shadow`: list of [x, y]
      - `sclera_mask`: boolean (H, W) mask of detected sclera cavities
    """
    arr = np.asarray(rgba, dtype=np.uint8)
    h, w = arr.shape[:2]
    alpha = arr[..., 3] >= 128
    out = arr.copy()
    sclera_mask = np.zeros((h, w), dtype=bool)
    changes: List[Dict] = []
    preserved_shadow: List[List[int]] = []
    eye_boxes: List[List[int]] = []
    white_hex = rgb_to_hex(white_rgb)

    pair = locate_eye_pair(arr, boxes=boxes)
    if pair is not None:
        rc, gc = pair
        rcx = sum(p[0] for p in rc) / len(rc)
        gcx = sum(p[0] for p in gc) / len(gc)
        mid_x: Optional[int] = int(round((rcx + gcx) / 2.0))
        eye_list: List[Tuple[str, List[Tuple[int, int]]]] = [("left", rc), ("right", gc)]
    else:
        single = locate_single_side_eye(arr, boxes=boxes)
        if single is None:
            return {
                "cleaned_rgba": out,
                "white_hex": white_hex,
                "eyes_found": 0,
                "eye_boxes": [],
                "changed_count": 0,
                "changes": [],
                "preserved_shadow_count": 0,
                "preserved_shadow": [],
                "sclera_mask": sclera_mask,
            }
        mid_x = None
        eye_list = [single]

    for side_idx, (side, iris_pts) in enumerate(eye_list):
        ix0 = min(p[0] for p in iris_pts)
        ix1 = max(p[0] for p in iris_pts)
        iy0 = min(p[1] for p in iris_pts)
        iy1 = max(p[1] for p in iris_pts)
        iw, ih = ix1 - ix0 + 1, iy1 - iy0 + 1
        tiny_iris = (iw <= 4 and ih <= 4)

        if boxes and len(boxes) == len(eye_list) and len(boxes) == 2:
            bx0, by0, bx1, by1 = boxes[side_idx]
            wx0, wy0, wx1, wy1 = max(0, bx0), max(0, by0), min(w - 1, bx1 - 1), min(h - 1, by1 - 1)
        else:
            pad_x = 8 if tiny_iris else 6
            pad_y_up = 6 if tiny_iris else 5
            pad_y_dn = 5 if tiny_iris else 3
            wx0 = max(0, ix0 - pad_x)
            wx1 = min(w - 1, ix1 + pad_x)
            if mid_x is not None:
                if side == "left":
                    wx1 = min(wx1, mid_x - 1)
                else:
                    wx0 = max(wx0, mid_x + 1)
            wy0 = max(0, iy0 - pad_y_up)
            wy1 = min(h - 1, iy1 + pad_y_dn)
            if boxes and len(boxes) == 1:
                bx0, by0, bx1, by1 = boxes[0]
                wx0 = max(wx0, bx0)
                wy0 = max(wy0, by0)
                wx1 = min(wx1, bx1 - 1)
                wy1 = min(wy1, by1 - 1)

        if wx0 > wx1 or wy0 > wy1:
            continue

        # Flood-expand iris mask into directly 4-connected lower-iris glow (never overwrite iris glow)
        iris_m = np.zeros((h, w), dtype=bool)
        q = deque()
        for p in iris_pts:
            iris_m[p[1], p[0]] = True
            q.append(p)
        while q:
            cx, cy = q.popleft()
            for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                if wx0 <= nx <= wx1 and wy0 <= ny <= wy1 and alpha[ny, nx] and not iris_m[ny, nx]:
                    nc = (int(arr[ny, nx, 0]), int(arr[ny, nx, 1]), int(arr[ny, nx, 2]))
                    if side == "left" and (_is_rose_iris(nc) or _is_rose_glow(nc)):
                        iris_m[ny, nx] = True
                        q.append((nx, ny))
                    elif side == "right" and _is_gold_iris(nc):
                        iris_m[ny, nx] = True
                        q.append((nx, ny))

        iys, ixs = np.where(iris_m)
        ix0, ix1 = int(ixs.min()), int(ixs.max())
        iy0, iy1 = int(iys.min()), int(iys.max())
        icy = (iy0 + iy1) / 2.0

        wall = np.zeros((h, w), dtype=bool)
        white_m = np.zeros((h, w), dtype=bool)
        dark_m = np.zeros((h, w), dtype=bool)
        tear_m = np.zeros((h, w), dtype=bool)
        for y in range(wy0, wy1 + 1):
            for x in range(wx0, wx1 + 1):
                if not alpha[y, x]:
                    wall[y, x] = True
                    continue
                if iris_m[y, x]:
                    continue
                c = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
                if _is_dark_outline(c):
                    dark_m[y, x] = True
                elif _is_eye_white(c):
                    white_m[y, x] = True
                elif _is_tear_blue(c):
                    tear_m[y, x] = True
                elif _is_hair_color(c):
                    wall[y, x] = True

        # Re-evaluate tiny_iris after glow expansion & dark-iris check:
        # True cartoon shocked/startled dot-eyes have tiny iris (<=4x4) AND tiny pupil (<=4 dark px touching iris),
        # unlike large anime eyes (cheer-1, wave_oh-1) whose dark upper iris has >=10 dark pixels touching the rose/gold lower iris.
        iw_exp, ih_exp = ix1 - ix0 + 1, iy1 - iy0 + 1
        dark_touching_iris = 0
        for y in range(max(wy0, iy0 - 1), min(wy1, iy1 + 1) + 1):
            for x in range(max(wx0, ix0 - 1), min(wx1, ix1 + 1) + 1):
                if dark_m[y, x] and any(
                    0 <= y + dy < h and 0 <= x + dx < w and iris_m[y + dy, x + dx]
                    for dy in (-1, 0, 1)
                    for dx in (-1, 0, 1)
                ):
                    dark_touching_iris += 1
        tiny_iris = (iw_exp <= 4 and ih_exp <= 4 and dark_touching_iris <= 4)

        # Helper: check if a dark pixel directly touches iris (1px dark iris rim / pupil)
        def _is_non_iris_dark(x: int, y: int) -> bool:
            if not dark_m[y, x]:
                return False
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and iris_m[ny, nx]:
                        return False
            return True

        # Valid sclera white seeds inside the eye (excludes forehead/cheek white beyond dark rim/lash)
        valid_white = np.zeros((h, w), dtype=bool)
        max_w_y = wy1 if tiny_iris else iy1
        for y in range(wy0, min(wy1, max_w_y) + 1):
            for x in range(wx0, wx1 + 1):
                if not white_m[y, x]:
                    continue
                if y < iy0 and any(dark_m[yy, x] or wall[yy, x] for yy in range(y + 1, min(h, int(round(icy)) + 1))):
                    continue
                if y > iy1 and any(dark_m[yy, x] or wall[yy, x] for yy in range(int(round(icy)), y)):
                    continue
                if x < ix0:
                    steps = range(x + 1, ix0)
                    if any(wall[y, xx] or _is_non_iris_dark(xx, y) for xx in steps):
                        continue
                elif x > ix1:
                    steps = range(ix1 + 1, x)
                    if any(wall[y, xx] or _is_non_iris_dark(xx, y) for xx in steps):
                        continue
                valid_white[y, x] = True

        cavity = np.zeros((h, w), dtype=bool)
        # Only treat as giant round shocked/startled eye when iris is tiny AND surrounded by substantial sclera white (>= 4 px)
        if tiny_iris and int(valid_white.sum()) >= 4:
            # Filter out isolated 1px cheek speckles that do not belong to any >=2px white component or touch iris
            vw_comps = _find_components_8(valid_white)
            filtered_vw = np.zeros((h, w), dtype=bool)
            for comp in vw_comps:
                touches_i = any(
                    0 <= cy + dy < h and 0 <= cx + dx < w and iris_m[cy + dy, cx + dx]
                    for cx, cy in comp
                    for dy in (-1, 0, 1)
                    for dx in (-1, 0, 1)
                )
                if len(comp) >= 2 or touches_i:
                    for cx, cy in comp:
                        filtered_vw[cy, cx] = True
            valid_white = filtered_vw

            hull_seeds = [(int(x), int(y)) for y, x in zip(iys.tolist(), ixs.tolist())] + [
                (x, y)
                for y in range(wy0, wy1 + 1)
                for x in range(wx0, wx1 + 1)
                if valid_white[y, x]
            ]
            if len(hull_seeds) >= 3:
                poly = _convex_hull(hull_seeds)
                for y in range(wy0, wy1 + 1):
                    for x in range(wx0, wx1 + 1):
                        if not alpha[y, x] or wall[y, x] or dark_m[y, x] or iris_m[y, x] or tear_m[y, x]:
                            continue
                        if valid_white[y, x] or _point_in_convex_poly(x, y, poly):
                            if y < iy0 and any(dark_m[yy, x] for yy in range(y + 1, min(h, int(round(icy)) + 1))):
                                continue
                            if y > iy1 and any(dark_m[yy, x] for yy in range(int(round(icy)), y)):
                                continue
                            if x < ix0 and any(_is_non_iris_dark(xx, y) for xx in range(x + 1, ix0)):
                                continue
                            if x > ix1 and any(_is_non_iris_dark(xx, y) for xx in range(ix1 + 1, x)):
                                continue
                            cavity[y, x] = True
        elif int(valid_white.sum()) >= 2:
            # Normal / wide anime eyes: exclude skin reachable from cheek/nosebridge without crossing dark/white/iris
            barrier = dark_m | iris_m | valid_white | wall | tear_m
            outside = np.zeros((h, w), dtype=bool)
            oq = deque()
            # Seed from nosebridge edge and lower cheek region (y > iy1) + window top/bottom borders
            nose_x = wx1 if side == "left" else wx0
            for y in range(wy0, wy1 + 1):
                if not barrier[y, nose_x] and not outside[y, nose_x]:
                    outside[y, nose_x] = True
                    oq.append((nose_x, y))
            for y in range(min(wy1, iy1 + 1), wy1 + 1):
                for x in range(wx0, wx1 + 1):
                    if not barrier[y, x] and not outside[y, x]:
                        outside[y, x] = True
                        oq.append((x, y))
            for x in range(wx0, wx1 + 1):
                if not barrier[wy0, x] and not outside[wy0, x]:
                    outside[wy0, x] = True
                    oq.append((x, wy0))
            while oq:
                cx, cy = oq.popleft()
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if wx0 <= nx <= wx1 and wy0 <= ny <= wy1 and not outside[ny, nx] and not barrier[ny, nx]:
                        outside[ny, nx] = True
                        oq.append((nx, ny))

            eye_frame = dark_m | iris_m | valid_white
            for y in range(wy0, min(wy1, iy1) + 1):
                for x in range(wx0, wx1 + 1):
                    if not alpha[y, x] or wall[y, x] or dark_m[y, x] or iris_m[y, x] or tear_m[y, x]:
                        continue
                    if valid_white[y, x]:
                        cavity[y, x] = True
                        continue
                    if outside[y, x]:
                        continue
                    has_l = any(eye_frame[y, xx] for xx in range(wx0, x))
                    has_r = any(eye_frame[y, xx] for xx in range(x + 1, wx1 + 1))
                    has_u = any(eye_frame[yy, x] for yy in range(wy0, y))
                    has_d = any(eye_frame[yy, x] for yy in range(y + 1, min(h, iy1 + 2)))
                    if not (has_l and has_r and has_u and has_d):
                        continue
                    cavity[y, x] = True

        # Include upper-lash pale-lavender shadow pixels sitting directly between upper lash (or overlay alpha=0) and sclera
        for y in range(wy0, wy1 + 1):
            for x in range(wx0, wx1 + 1):
                if cavity[y, x] or not alpha[y, x] or wall[y, x] or dark_m[y, x] or iris_m[y, x] or tear_m[y, x]:
                    continue
                c = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
                if _is_shadow_color(c) and y + 1 < h and (valid_white[y + 1, x] or cavity[y + 1, x]):
                    if y == 0 or dark_m[y - 1, x] or not alpha[y - 1, x]:
                        cavity[y, x] = True

        # Detect neat 1px horizontally continuous lavender shadow band directly under upper dark lash
        shadow_cand = np.zeros((h, w), dtype=bool)
        if preserve_shadow:
            for y in range(wy0, wy1 + 1):
                for x in range(wx0, wx1 + 1):
                    if not cavity[y, x]:
                        continue
                    c = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
                    if not _is_shadow_color(c):
                        continue
                    under_lash = (
                        (y > 0 and dark_m[y - 1, x])
                        or (y > 0 and not alpha[y - 1, x] and h <= 40)
                        or (
                            y > 1
                            and dark_m[y - 2, x]
                            and alpha[y - 1, x]
                            and _is_shadow_color((int(arr[y - 1, x, 0]), int(arr[y - 1, x, 1]), int(arr[y - 1, x, 2])))
                        )
                    )
                    if under_lash:
                        shadow_cand[y, x] = True

        keep_shadow = np.zeros((h, w), dtype=bool)
        if preserve_shadow:
            for y in range(wy0, wy1 + 1):
                x = wx0
                while x <= wx1:
                    if shadow_cand[y, x]:
                        xs = x
                        while x <= wx1 and shadow_cand[y, x]:
                            x += 1
                        if x - xs >= 2:
                            for xx in range(xs, x):
                                keep_shadow[y, xx] = True
                                preserved_shadow.append([int(xx), int(y)])
                    else:
                        x += 1

        # Record sclera cavity and apply pure eye-white replacement
        sclera_mask |= cavity
        cys, cxs = np.where(cavity | iris_m)
        if len(cxs) > 0:
            eye_boxes.append([int(cxs.min()), int(cys.min()), int(cxs.max()) + 1, int(cys.max()) + 1])

        for y in range(wy0, wy1 + 1):
            for x in range(wx0, wx1 + 1):
                if not cavity[y, x] or keep_shadow[y, x]:
                    continue
                c = (int(arr[y, x, 0]), int(arr[y, x, 1]), int(arr[y, x, 2]))
                if _is_eye_white(c) or _is_rose_iris(c) or _is_gold_iris(c) or _is_tear_blue(c):
                    continue
                out[y, x, :3] = white_rgb
                out[y, x, 3] = 255
                changes.append({
                    "x": int(x),
                    "y": int(y),
                    "side": side,
                    "orig_hex": rgb_to_hex(c),
                    "new_hex": white_hex,
                })

    return {
        "cleaned_rgba": out,
        "white_hex": white_hex,
        "eyes_found": len(eye_list),
        "eye_boxes": eye_boxes,
        "changed_count": len(changes),
        "changes": changes,
        "preserved_shadow_count": len(preserved_shadow),
        "preserved_shadow": preserved_shadow,
        "sclera_mask": sclera_mask,
    }


def _load_font(size: int) -> ImageFont.ImageFont:
    for fname in ("consola.ttf", "arial.ttf", "DejaVuSansMono.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(fname, size)
        except Exception:
            pass
    return ImageFont.load_default()


def render_eyewhite_review(
    rows: Sequence[Tuple[str, np.ndarray, np.ndarray, Dict]],
    out_path: Path,
    scale: int = 8,
) -> None:
    """
    Render an 8x before/after eye comparison sheet:
    one row per frame -> [Original eye crop | Cleaned eye crop].
    """
    crops = []
    for label, orig, cleaned, res in rows:
        h, w = orig.shape[:2]
        if res["eye_boxes"]:
            x0 = min(b[0] for b in res["eye_boxes"])
            y0 = min(b[1] for b in res["eye_boxes"])
            x1 = max(b[2] for b in res["eye_boxes"])
            y1 = max(b[3] for b in res["eye_boxes"])
            pad_x, pad_y = (4, 3) if h <= 40 else (6, 5)
            x0 = max(0, x0 - pad_x)
            y0 = max(0, y0 - pad_y)
            x1 = min(w, x1 + pad_x)
            y1 = min(h, y1 + pad_y)
        else:
            x0, y0, x1, y1 = 0, 0, w, h
        crops.append((label, orig[y0:y1, x0:x1], cleaned[y0:y1, x0:x1], res))

    if not crops:
        return

    f_hdr = _load_font(16)
    f_lbl = _load_font(13)
    max_cw = max(c[1].shape[1] for c in crops) * scale
    pad = 16
    lbl_h = 22
    hdr_h = 40
    row_heights = [c[1].shape[0] * scale + lbl_h + 12 for c in crops]
    total_w = max_cw * 2 + pad * 3
    total_h = hdr_h + sum(row_heights) + pad

    sheet = Image.new("RGBA", (total_w, total_h), (236, 239, 246, 255))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle([0, 0, total_w, hdr_h], fill=(27, 20, 46, 255))
    total_chg = sum(c[3]["changed_count"] for c in crops)
    white_hex = crops[0][3]["white_hex"]
    draw.text(
        (pad, 10),
        f"Eye-White Review ({scale}x) | {len(crops)} frames | {total_chg} px -> {white_hex} | L: Orig  R: Cleaned",
        fill=(253, 250, 255, 255),
        font=f_hdr,
    )

    bg_col = (248, 250, 254, 255)
    bdr_col = (176, 182, 204, 255)
    y_cur = hdr_h + 8
    for (label, b_arr, a_arr, res), rh in zip(crops, row_heights):
        bw, bh = b_arr.shape[1] * scale, b_arr.shape[0] * scale
        info = f"{label}   changed={res['changed_count']} px   shadow_kept={res['preserved_shadow_count']} px"
        draw.text((pad, y_cur + 2), info, fill=(28, 32, 48, 255), font=f_lbl)

        b_up = Image.fromarray(b_arr).resize((bw, bh), Image.Resampling.NEAREST)
        a_up = Image.fromarray(a_arr).resize((bw, bh), Image.Resampling.NEAREST)

        for ci, im in enumerate((b_up, a_up)):
            x0 = pad + ci * (max_cw + pad)
            cy = y_cur + lbl_h
            cell = Image.new("RGBA", (bw, bh), bg_col)
            cell.alpha_composite(im, (0, 0))
            sheet.alpha_composite(cell, (x0, cy))
            draw.rectangle([x0, cy, x0 + bw - 1, cy + bh - 1], outline=bdr_col, width=2)
        y_cur += rh

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(out_path)
