#!/usr/bin/env python3
"""Restore native 1x pixel-art sprites from reference video frames.

Pipeline:
  1. Fine grid detection (0.002-px step) via grid.py edge profiles on the character ROI.
  2. Interior-center median downsampling to remove video-edge ringing.
  3. Closed-outline background removal (border flood-fill + enclosed pocket seeds +
     manual pixel overrides for outline verification; never blind global color thresholding).
  4. Feature-preserving palette quantization (<= 48 colors, protecting small high-contrast
     features like eyes, blush/mouth, gold stars, and hairpin).
  5. Binary-alpha & orphan-pixel cleanup, canvas alignment to target baseline.
  6. Two-frame breathing generator (remove 1 torso row, drop head/shoulders 1 px, anchor feet).
  7. Comparison sheet (@8x on dark & light backgrounds) and 650ms breathing GIF export.

Usage:
    python art/tools/restore.py idle
    python art/tools/restore.py restore --image <frame.png> --roi x0,y0,x1,y1 --out <out.png> ...
"""

import argparse
import json
import math
import sys
from collections import Counter, deque
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple
from PIL import Image, ImageDraw, ImageFont

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import grid
import check as sprite_check


RGB = Tuple[int, int, int]


def rgb_dist2(a: RGB, b: RGB) -> float:
    """Perceptually weighted squared RGB distance (redmean approximation)."""
    rmean = 0.5 * (a[0] + b[0])
    dr = a[0] - b[0]
    dg = a[1] - b[1]
    db = a[2] - b[2]
    return (2.0 + rmean / 256.0) * dr * dr + 4.0 * dg * dg + (2.0 + (255.0 - rmean) / 256.0) * db * db


def rgb_l1(a: RGB, b: RGB) -> int:
    return abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2])


def fine_detect_grid(
    img_path: Path,
    roi: Tuple[int, int, int, int],
    coarse_min: float = 3.0,
    coarse_max: float = 12.0,
    fine_half: float = 0.08,
    fine_step: float = 0.002,
) -> Dict:
    """Run coarse grid.py detection then refine scale & offset to 0.002 precision."""
    roi_str = ",".join(map(str, roi))
    coarse = grid.detect_grid(img_path, roi_str=roi_str, min_scale=coarse_min, max_scale=coarse_max)
    im = Image.open(img_path).convert("RGB")
    gx, gy = grid.edge_profiles(im, roi)

    def refine_1d(profile: List[float], s_center: float) -> Tuple[float, float, float]:
        n = len(profile)
        mean_v = sum(profile) / max(1, n)
        best = (-1.0, s_center, 0.0)
        steps = int(round(2.0 * fine_half / fine_step))
        for i in range(steps + 1):
            S = s_center - fine_half + i * fine_step
            if S < 1.5:
                continue
            for pi in range(40):
                off = (pi / 40.0) * S
                tot = 0.0
                cnt = 0
                k = 0
                while True:
                    idx = int(round(off + k * S))
                    if idx >= n:
                        break
                    tot += profile[idx]
                    cnt += 1
                    k += 1
                val = (tot / max(1, cnt)) / (mean_v + 1e-6)
                if val > best[0]:
                    best = (val, S, off)
        return best

    rx_ratio, sx, rx_off = refine_1d(gx, coarse["x"]["scale"])
    ry_ratio, sy, ry_off = refine_1d(gy, coarse["y"]["scale"])
    ox = (roi[0] + 1 + rx_off) % sx
    oy = (roi[1] + 1 + ry_off) % sy
    return {
        "file": str(img_path),
        "roi": list(roi),
        "coarse_sx": coarse["x"]["scale"],
        "coarse_sy": coarse["y"]["scale"],
        "sx": round(sx, 4),
        "sy": round(sy, 4),
        "ox": round(ox, 4),
        "oy": round(oy, 4),
        "peak_ratio_x": round(rx_ratio, 4),
        "peak_ratio_y": round(ry_ratio, 4),
    }


def downsample_interior_median(
    img: Image.Image,
    roi: Tuple[int, int, int, int],
    sx: float,
    sy: float,
    ox: float,
    oy: float,
) -> Image.Image:
    """Sample each native art-pixel cell at its interior center (3x3 sub-grid median)."""
    rgb = img.convert("RGB")
    px = rgb.load()
    w, h = rgb.size
    x0, y0, x1, y1 = roi

    k0x = int((x0 - ox) // sx)
    k1x = int((x1 - ox) // sx)
    k0y = int((y0 - oy) // sy)
    k1y = int((y1 - oy) // sy)

    out = Image.new("RGB", (k1x - k0x, k1y - k0y))
    opx = out.load()

    # Use inner +-15% offsets around cell center (stays strictly inside even for s ~ 4px)
    dx_list = (-0.14 * sx, 0.0, 0.14 * sx)
    dy_list = (-0.14 * sy, 0.0, 0.14 * sy)

    for iy, ky in enumerate(range(k0y, k1y)):
        cy = oy + (ky + 0.5) * sy
        ys = [max(0, min(h - 1, int(round(cy + d)))) for d in dy_list]
        for ix, kx in enumerate(range(k0x, k1x)):
            cx = ox + (kx + 0.5) * sx
            xs = [max(0, min(w - 1, int(round(cx + d)))) for d in dx_list]
            rs, gs, bs = [], [], []
            for vy in ys:
                for vx in xs:
                    r, g, b = px[vx, vy]
                    rs.append(r)
                    gs.append(g)
                    bs.append(b)
            rs.sort()
            gs.sort()
            bs.sort()
            m = len(rs) // 2
            opx[ix, iy] = (rs[m], gs[m], bs[m])
    return out


def is_outline_color(c: RGB) -> bool:
    """Dark navy/plum pixel-art outline used by Oo肥鱼O (#100820 .. #382452)."""
    r, g, b = c
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    return luma <= 44 and max(r, g, b) <= 78


def is_deep_outline_color(c: RGB) -> bool:
    """Core near-black navy/plum 1px ink outline (#100820 .. #281844), darker than stage curtains."""
    r, g, b = c
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    return luma <= 32 and max(r, g, b) <= 68


def is_stage_floor_molding(c: RGB) -> bool:
    """Dusty mauve-gray/pink-tan stage molding & sunlit floor never used on Neon Cat."""
    r, g, b = c
    # Stage molding line (#b68aa4)
    if 155 <= r <= 208 and 120 <= g <= 165 and 150 <= b <= 190 and (r - g) >= 22 and (b - g) >= 15:
        return True
    # Sunlit stage floor planks & pink-lit floor around feet (#9e7b84 .. #d6969a)
    if 148 <= r <= 218 and 110 <= g <= 162 and 112 <= b <= 172 and (r - g) >= 22 and (r - b) >= 8:
        return True
    return False


def is_cool_navy_garment(c: RGB) -> bool:
    """Saturated cool indigo-navy shoe/skirt fill (#383070 .. #5a4f95), never stage floor."""
    r, g, b = c
    return b >= 105 and (b - r) >= 35 and (b - g) >= 40


def is_bright_sprite_color(c: RGB) -> bool:
    """Pixels clearly belonging to Neon Cat's bright fills (hair/skin/white/gold/pink/eyes)."""
    if is_stage_floor_molding(c):
        return False
    r, g, b = c
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    # Lavender/pink hair, white cloth, pale skin, yellow gold, bright rose/amber eyes
    if luma >= 140:
        return True
    if b >= 182 and (b - g) >= 24:  # saturated lavender/lilac hair shadow (excludes purple stage curtains b<=165)
        return True
    if r >= 160 and g <= 115:  # rose eye / blush accent
        return True
    return False


def segment_closed_outline(
    ds: Image.Image,
    pocket_seeds: Optional[Sequence[Tuple[int, int]]] = None,
    step_l1_thresh: int = 58,
    keep_pixels: Optional[Iterable[Tuple[int, int]]] = None,
    drop_pixels: Optional[Iterable[Tuple[int, int]]] = None,
    protect_rows_top: int = 0,
) -> Image.Image:
    """Remove background using strict 1px closed-outline barrier + background flood-fill.

    1. Mark pixels as definite bright sprite interior (hair/skin/blouse/socks/eyes/gold).
    2. Mark strict 1-pixel dark character outline pixels directly adjacent (8-neighbor) to
       bright sprite interior, PLUS deep dark-ink outline pixels (luma <= 32) that sit on a
       sharp contrast edge (adjacent to luma >= 62 such as dark navy shoes/skirt or stage floor).
       This seals closed outlines around dark garments (like navy shoe uppers) without ever
       capturing dark purple stage curtains as a 2nd outline layer.
    3. Flood-fill background starting from all border pixels + enclosed pocket seeds, stopping
       at the closed 1px outline barrier.
    4. Apply optional verified pixel keep/drop overrides and strip detached specks.
    """
    w, h = ds.size
    px = ds.load()

    # Step A: Identify definite bright sprite interior pixels and per-pixel luminance
    bright = [[is_bright_sprite_color(px[x, y]) for x in range(w)] for y in range(h)]
    luma_map = [
        [0.299 * px[x, y][0] + 0.587 * px[x, y][1] + 0.114 * px[x, y][2] for x in range(w)]
        for y in range(h)
    ]

    # Step B: Strict 1-pixel adjacency to bright interior + high-contrast deep outline detection
    near_bright_1 = [[False] * w for _ in range(h)]
    max_nb_luma = [[0.0] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            b_flag = False
            m_luma = 0.0
            for dy in (-1, 0, 1):
                ny = y + dy
                if 0 <= ny < h:
                    for dx in (-1, 0, 1):
                        nx = x + dx
                        if 0 <= nx < w:
                            if bright[ny][nx]:
                                b_flag = True
                            if luma_map[ny][nx] > m_luma:
                                m_luma = luma_map[ny][nx]
            near_bright_1[y][x] = b_flag
            max_nb_luma[y][x] = m_luma

    barrier = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            if y < protect_rows_top:
                continue
            c = px[x, y]
            if bright[y][x]:
                barrier[y][x] = True
            elif is_outline_color(c) and near_bright_1[y][x]:
                barrier[y][x] = True
            elif is_deep_outline_color(c) and max_nb_luma[y][x] >= 62.0:
                barrier[y][x] = True

    # Step C: Flood-fill background from image border + enclosed pocket seeds
    bg = [[False] * w for _ in range(h)]
    q: deque = deque()

    def seed_if_valid(sx: int, sy: int):
        if 0 <= sx < w and 0 <= sy < h and not bg[sy][sx] and not barrier[sy][sx]:
            bg[sy][sx] = True
            q.append((sx, sy))

    for x in range(w):
        seed_if_valid(x, 0)
        seed_if_valid(x, h - 1)
    for y in range(h):
        seed_if_valid(0, y)
        seed_if_valid(w - 1, y)
    for y in range(min(h, protect_rows_top)):
        for x in range(w):
            if not bg[y][x]:
                bg[y][x] = True
                q.append((x, y))

    if pocket_seeds:
        for (sx, sy) in pocket_seeds:
            if 0 <= sx < w and 0 <= sy < h and not bg[sy][sx] and not barrier[sy][sx]:
                bg[sy][sx] = True
                q.append((sx, sy))

    while q:
        x, y = q.popleft()
        c0 = px[x, y]
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nx, ny = x + dx, y + dy
            if not (0 <= nx < w and 0 <= ny < h):
                continue
            if bg[ny][nx] or barrier[ny][nx]:
                continue
            c1 = px[nx, ny]
            # Step smoothly across background curtain/floor/molding transitions,
            # while never jumping from stage floor into cool indigo-navy shoes/garments.
            if is_cool_navy_garment(c1):
                continue
            if (
                rgb_l1(c0, c1) <= step_l1_thresh
                or is_stage_floor_molding(c1)
                or is_stage_floor_molding(c0)
            ):
                bg[ny][nx] = True
                q.append((nx, ny))

    # Step D: Apply manual keep/drop overrides if provided
    if keep_pixels:
        for (kx, ky) in keep_pixels:
            if 0 <= kx < w and 0 <= ky < h:
                bg[ky][kx] = False
    if drop_pixels:
        for (dx, dy) in drop_pixels:
            if 0 <= dx < w and 0 <= dy < h:
                bg[dy][dx] = True

    # Step E: Keep only largest 8-connected foreground component (eliminates stray border/banner artifacts)
    visited = [[False] * w for _ in range(h)]
    comps = []
    for y in range(h):
        for x in range(w):
            if bg[y][x] or visited[y][x]:
                continue
            comp = []
            cq = deque([(x, y)])
            visited[y][x] = True
            while cq:
                cx, cy = cq.popleft()
                comp.append((cx, cy))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < w and 0 <= ny < h and not bg[ny][nx] and not visited[ny][nx]:
                            visited[ny][nx] = True
                            cq.append((nx, ny))
            comps.append(comp)

    fg_set: Set[Tuple[int, int]] = set()
    if comps:
        comps.sort(key=len, reverse=True)
        fg_set = set(comps[0])

    # Remove any 4-connected orphan pixels sticking out of the main component
    changed = True
    while changed:
        changed = False
        to_drop = []
        for (x, y) in fg_set:
            n4 = sum(1 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)) if (x + dx, y + dy) in fg_set)
            if n4 == 0:
                to_drop.append((x, y))
        if to_drop:
            for p in to_drop:
                fg_set.remove(p)
            changed = True

    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()
    for (x, y) in fg_set:
        r, g, b = px[x, y]
        opx[x, y] = (r, g, b, 255)
    return out


def is_cool_outline_on_bright_bg(c: RGB) -> bool:
    """Detect Oo肥鱼O's dark navy-plum 1px character outline against warm bright market backgrounds.

    Market shelf/frame wood lines are warm orange-brown (r - b >= 28), whereas Neon Cat's
    outline is dark cool navy-plum or near-black ink (luma <= 64 and r - b <= 20).
    """
    r, g, b = c
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    if luma <= 48 and max(r, g, b) <= 84:
        return True
    # Soft dark plum/navy outline pixels around socks, skin, and hair (#362658 .. #583a76)
    if luma <= 68 and (r - b) <= 18 and max(r, g, b) <= 108:
        return True
    if luma <= 88 and b >= r + 10 and (b - g) >= 22:
        return True
    return False


def is_neon_sprite_chroma(c: RGB) -> bool:
    """Distinct saturated lavender/pink/purple sprite chroma not present in pastel walls or wood."""
    r, g, b = c
    # Saturated lavender/lilac/pink hair & bow (excludes low-sat pastel stall wall #dadbf5 where b-g~24)
    if b >= 160 and (b - g) >= 44:
        return True
    if b >= 95 and (b - r) >= 24 and (b - g) >= 28:  # navy skirt / shoes
        return True
    return False


def is_pure_sprite_white(c: RGB) -> bool:
    """Pure crisp white-lilac (#f2eeff .. #ffffff) of Neon Cat's socks & skirt ruffle (brighter than market BG)."""
    r, g, b = c
    return r >= 240 and g >= 235 and b >= 242


def is_sprite_pink_ear(c: RGB) -> bool:
    """Neon Cat's pink inner cat ear & blush (#f0a0b4 .. #ffdce6), distinct from gray/cream walls."""
    r, g, b = c
    return r >= 225 and 155 <= g <= 222 and 175 <= b <= 238 and (r - g) >= 16 and (b - g) >= 8


def is_sprite_peach_skin(c: RGB) -> bool:
    """Neon Cat's warm pale peach skin (#fce2d6 .. #fff2ea) for face/thigh/knee continuity."""
    r, g, b = c
    return r >= 244 and 212 <= g <= 242 and 204 <= b <= 236 and (r - b) >= 14


def segment_bright_bg(
    ds: Image.Image,
    pocket_seeds: Optional[Sequence[Tuple[int, int]]] = None,
    keep_pixels: Optional[Iterable[Tuple[int, int]]] = None,
    drop_pixels: Optional[Iterable[Tuple[int, int]]] = None,
    protect_rows_top: int = 0,
    protect_rows_bottom: int = 0,
    keep_center: Optional[Tuple[int, int]] = None,
) -> Image.Image:
    """Conservative bright-background removal (BV1jdyyzUEsb) preserving ears, ahoge, hair & shoes.

    Protects Neon Cat's cool-navy 1px outline, saturated lavender/pink/navy fills, pink inner
    cat ears, peach skin, lower-body pure-white socks/ruffle, AND soft dark-plum outline pixels
    bordering any protected fill so peripheral details (cat ears, ahoge, hair tips, shoes) are
    never eaten by background flood-fill.
    """
    w, h = ds.size
    px = ds.load()

    # Conservative core sprite fills: lavender/pink/navy chroma + pink inner ear + peach skin + lower white socks
    core_fill = [[False] * w for _ in range(h)]
    for y in range(h):
        if y < protect_rows_top or y >= h - protect_rows_bottom:
            continue
        for x in range(w):
            c = px[x, y]
            if is_neon_sprite_chroma(c) or is_sprite_pink_ear(c) or is_sprite_peach_skin(c):
                core_fill[y][x] = True
            elif y >= int(h * 0.55) and is_pure_sprite_white(c):
                core_fill[y][x] = True

    near_core = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            if not core_fill[y][x]:
                continue
            for dy in (-1, 0, 1):
                ny = y + dy
                if 0 <= ny < h:
                    for dx in (-1, 0, 1):
                        nx = x + dx
                        if 0 <= nx < w:
                            near_core[ny][nx] = True

    barrier = [[False] * w for _ in range(h)]
    for y in range(h):
        if y < protect_rows_top or y >= h - protect_rows_bottom:
            continue
        for x in range(w):
            c = px[x, y]
            if core_fill[y][x] or is_cool_outline_on_bright_bg(c):
                barrier[y][x] = True
            elif near_core[y][x]:
                # Conservatively protect soft dark-plum/lilac 1px outlines bordering ears, ahoge, hair & socks
                r, g, b = c
                luma = 0.299 * r + 0.587 * g + 0.114 * b
                if luma <= 155 and (r - b) <= 24:
                    barrier[y][x] = True

    bg = [[False] * w for _ in range(h)]
    q: deque = deque()

    def seed(sx: int, sy: int):
        if 0 <= sx < w and 0 <= sy < h and not bg[sy][sx] and not barrier[sy][sx]:
            bg[sy][sx] = True
            q.append((sx, sy))

    for x in range(w):
        seed(x, 0)
        seed(x, h - 1)
    for y in range(h):
        seed(0, y)
        seed(w - 1, y)
    for y in range(min(h, protect_rows_top)):
        for x in range(w):
            if not bg[y][x]:
                bg[y][x] = True
                q.append((x, y))
    for y in range(max(0, h - protect_rows_bottom), h):
        for x in range(w):
            if not bg[y][x]:
                bg[y][x] = True
                q.append((x, y))

    if pocket_seeds:
        for (sx, sy) in pocket_seeds:
            if 0 <= sx < w and 0 <= sy < h and not bg[sy][sx]:
                bg[sy][sx] = True
                q.append((sx, sy))

    while q:
        x, y = q.popleft()
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nx, ny = x + dx, y + dy
            if not (0 <= nx < w and 0 <= ny < h):
                continue
            if bg[ny][nx] or barrier[ny][nx]:
                continue
            bg[ny][nx] = True
            q.append((nx, ny))

    if keep_pixels:
        for (kx, ky) in keep_pixels:
            if 0 <= kx < w and 0 <= ky < h:
                bg[ky][kx] = False
    if drop_pixels:
        for (dx, dy) in drop_pixels:
            if 0 <= dx < w and 0 <= dy < h:
                bg[dy][dx] = True

    # Keep main connected component (preferring the one containing keep_center if specified)
    visited = [[False] * w for _ in range(h)]
    comps = []
    for y in range(h):
        for x in range(w):
            if bg[y][x] or visited[y][x]:
                continue
            comp = []
            cq = deque([(x, y)])
            visited[y][x] = True
            while cq:
                cx, cy = cq.popleft()
                comp.append((cx, cy))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < w and 0 <= ny < h and not bg[ny][nx] and not visited[ny][nx]:
                            visited[ny][nx] = True
                            cq.append((nx, ny))
            comps.append(comp)

    fg_set: Set[Tuple[int, int]] = set()
    if comps:
        if keep_center is not None:
            chosen = None
            for c_list in comps:
                if keep_center in c_list:
                    chosen = c_list
                    break
            if chosen is None:
                comps.sort(key=len, reverse=True)
                chosen = comps[0]
            fg_set = set(chosen)
        else:
            comps.sort(key=len, reverse=True)
            fg_set = set(comps[0])

    # Strip any 4-connected orphan pixels
    changed = True
    while changed:
        changed = False
        to_drop = [
            (x, y) for (x, y) in fg_set
            if sum(1 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)) if (x + dx, y + dy) in fg_set) == 0
        ]
        if to_drop:
            for p in to_drop:
                fg_set.remove(p)
            changed = True

    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()
    for (x, y) in fg_set:
        r, g, b = px[x, y]
        opx[x, y] = (r, g, b, 255)
    return out


# Canonical Neon Cat palette derived from native-ref.png (BV1jdyyzUEsb) & BV1241GzGEru.
# Kept concise (<= 40 colors) so compression noise collapses cleanly into flat Oo肥鱼O tones.
NEON_CAT_PALETTE: List[RGB] = [
    # Outlines (3)
    (27, 20, 46),     # #1b142e primary dark navy-plum outline
    (52, 35, 78),     # #34234e soft dark purple inner outline
    (86, 56, 114),    # #563872 warm plum internal hair/detail line
    # Hair: lavender -> lilac -> pink gradient + highlight + shadows (10)
    (112, 102, 208),  # #7066d0 deep lavender hair shadow
    (138, 128, 232),  # #8a80e8 mid-shadow lavender
    (166, 164, 254),  # #a6a4fe canonical main lavender hair
    (194, 192, 255),  # #c2c0ff pale lavender highlight
    (198, 160, 253),  # #c6a0fd lilac mid-gradient
    (220, 168, 252),  # #dca8fc lavender-pink transition
    (247, 178, 251),  # #f7b2fb canonical pink hair tips
    (255, 206, 252),  # #ffcefc bright pink hair highlight
    (216, 134, 224),  # #d886e0 pink hair shadow
    (166, 112, 212),  # #a670d4 lilac-pink deep shadow
    # Skin, blush, mouth & cat ear inner pink (6)
    (254, 234, 225),  # #feeae1 canonical skin base
    (247, 210, 204),  # #f7d2cc skin shadow
    (250, 180, 183),  # #fab4b7 blush / neutral mouth
    (242, 146, 166),  # #f292a6 deeper ear-inner pink
    (255, 204, 214),  # #ffccd6 light ear-inner pink
    (218, 128, 150),  # #da8096 ear shadow / warm cheek accent
    # Heterochromia eyes: left rose-magenta (3) & right amber-gold (3)
    (110, 28, 66),    # #6e1c42 deep rose iris upper
    (198, 42, 108),   # #c62a6c mid rose-magenta iris
    (244, 106, 158),  # #f46a9e bright rose iris lower
    (152, 86, 28),    # #98561c deep amber iris upper
    (232, 158, 44),   # #e89e2c mid amber-gold iris
    (255, 218, 96),   # #ffda60 bright gold iris lower
    # White blouse / socks / eye highlights + cool cloth shadows (4)
    (253, 250, 255),  # #fdfaff crisp white highlight / blouse / socks
    (232, 224, 246),  # #e8e0f6 light cool cloth shadow
    (204, 192, 228),  # #ccc0e4 mid cool cloth shadow
    (168, 154, 204),  # #a89acc deep cool cloth shadow
    # Purple chest bow & shoe sole (3)
    (224, 174, 248),  # #e0aef8 bow highlight
    (194, 132, 230),  # #c284e6 bow base / purple sole
    (142, 86, 184),   # #8e56b8 bow shadow
    # Navy skirt & shoes (3)
    (58, 52, 108),    # #3a346c navy skirt base
    (41, 35, 78),     # #29234e navy skirt / shoe deep shadow
    (84, 76, 142),    # #544c8e navy highlight / collar sheen
    # Gold stars & skirt trim (2)
    (246, 216, 122),  # #f6d87a bright gold star / trim
    (198, 158, 76),   # #c69e4c warm gold shadow
    # Gemini 4-point star hairpin cyan/ice highlight & tears (2)
    (154, 232, 255),  # #9ae8ff cyan star highlight / tear glow
    (118, 178, 248),  # #76b2f8 ice-blue star gradient / tear
    # Mini-cat clipboard green checkmark accent (2)
    (72, 200, 104),   # #48c868 bright green check
    (46, 152, 76),    # #2e984c deep green check
]


def build_adaptive_frame_palette(
    ds_rgb: Image.Image,
    fg_mask,
    base_palette: Sequence[RGB] = NEON_CAT_PALETTE,
    max_colors: int = 48,
    err_thresh: float = 42.0,
    merge_thresh: float = 28.0,
) -> Tuple[List[RGB], List[Tuple[RGB, int]]]:
    """Build a frame-specific palette: active base swatches + frame-specific outlier colors (<= max_colors).

    Pixels in fg_mask whose perceptual redmean distance sqrt(rgb_dist2) to the nearest base_palette
    swatch exceeds err_thresh are retained as frame-specific candidates, clustered greedily within
    merge_thresh, and prioritized by chroma + error + count so small high-contrast features (eyes,
    open mouth/tongue, tears, blush) are never crushed into idle's palette.

    Returns (frame_palette, extra_swatches_with_counts).
    """
    w, h = ds_rgb.size
    px = ds_rgb.load()
    err_thresh2 = err_thresh * err_thresh
    merge_thresh2 = merge_thresh * merge_thresh

    base_counts: Counter = Counter()
    outlier_counts: Counter = Counter()
    outlier_base_err: Dict[RGB, float] = {}

    for y in range(h):
        for x in range(w):
            if not fg_mask[y][x]:
                continue
            c = px[x, y]
            best_c = base_palette[0]
            best_d2 = rgb_dist2(c, best_c)
            for cand in base_palette[1:]:
                d2 = rgb_dist2(c, cand)
                if d2 < best_d2:
                    best_d2 = d2
                    best_c = cand
            if best_d2 <= err_thresh2:
                base_counts[best_c] += 1
            else:
                outlier_counts[c] += 1
                outlier_base_err[c] = math.sqrt(best_d2)

    active_base = [c for c in base_palette if base_counts[c] > 0]
    budget = max(0, max_colors - len(active_base))
    if not outlier_counts or budget == 0:
        return active_base, []

    # Sort unique outlier colors so high-chroma + high-error + frequent colors seed clusters first
    def seed_priority(c: RGB) -> float:
        chroma = max(c) - min(c)
        return outlier_counts[c] * (1.0 + 2.5 * (chroma / 255.0)) * (outlier_base_err[c] / max(1.0, err_thresh))

    sorted_outliers = sorted(outlier_counts.keys(), key=seed_priority, reverse=True)

    # Greedy perceptual clustering within merge_thresh
    # Each cluster: [sum_r, sum_g, sum_b, total_count, max_err]
    clusters: List[List[float]] = []
    for c in sorted_outliers:
        cnt = outlier_counts[c]
        err = outlier_base_err[c]
        best_idx = -1
        best_d2 = merge_thresh2
        for idx, cl in enumerate(clusters):
            cent = (int(round(cl[0] / cl[3])), int(round(cl[1] / cl[3])), int(round(cl[2] / cl[3])))
            d2 = rgb_dist2(c, cent)
            if d2 <= best_d2:
                best_d2 = d2
                best_idx = idx
        if best_idx >= 0:
            cl = clusters[best_idx]
            cl[0] += c[0] * cnt
            cl[1] += c[1] * cnt
            cl[2] += c[2] * cnt
            cl[3] += cnt
            if err > cl[4]:
                cl[4] = err
        else:
            clusters.append([float(c[0] * cnt), float(c[1] * cnt), float(c[2] * cnt), float(cnt), err])

    # If more clusters than remaining budget, greedily merge the closest pair of extra clusters
    while len(clusters) > budget:
        best_pair = (0, 1)
        best_score = 1e18
        for i in range(len(clusters)):
            ci = (int(round(clusters[i][0] / clusters[i][3])), int(round(clusters[i][1] / clusters[i][3])), int(round(clusters[i][2] / clusters[i][3])))
            for j in range(i + 1, len(clusters)):
                cj = (int(round(clusters[j][0] / clusters[j][3])), int(round(clusters[j][1] / clusters[j][3])), int(round(clusters[j][2] / clusters[j][3])))
                d2 = rgb_dist2(ci, cj)
                # Slightly resist merging vivid high-chroma colors with dull colors
                chroma_i = max(ci) - min(ci)
                chroma_j = max(cj) - min(cj)
                sc = d2 * (1.0 + 0.004 * abs(chroma_i - chroma_j))
                if sc < best_score:
                    best_score = sc
                    best_pair = (i, j)
        i, j = best_pair
        clusters[i][0] += clusters[j][0]
        clusters[i][1] += clusters[j][1]
        clusters[i][2] += clusters[j][2]
        clusters[i][3] += clusters[j][3]
        clusters[i][4] = max(clusters[i][4], clusters[j][4])
        clusters.pop(j)

    extra_swatches: List[Tuple[RGB, int]] = []
    seen = set(active_base)
    for cl in sorted(clusters, key=lambda item: item[3], reverse=True):
        rgb = (
            max(0, min(255, int(round(cl[0] / cl[3])))),
            max(0, min(255, int(round(cl[1] / cl[3])))),
            max(0, min(255, int(round(cl[2] / cl[3])))),
        )
        if rgb not in seen:
            seen.add(rgb)
            extra_swatches.append((rgb, int(cl[3])))

    frame_palette = list(active_base) + [c for c, _ in extra_swatches]
    return frame_palette, extra_swatches


def quantize_to_palette(
    rgba: Image.Image,
    palette: Sequence[RGB] = NEON_CAT_PALETTE,
    max_colors: int = 48,
) -> Image.Image:
    """Snap every opaque pixel to its perceptually nearest canonical palette swatch."""
    w, h = rgba.size
    px = rgba.load()
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()

    cache: Dict[RGB, RGB] = {}
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                continue
            key = (r, g, b)
            mapped = cache.get(key)
            if mapped is None:
                best_c = palette[0]
                best_d = rgb_dist2(key, best_c)
                for cand in palette[1:]:
                    d = rgb_dist2(key, cand)
                    if d < best_d:
                        best_d = d
                        best_c = cand
                cache[key] = best_c
                mapped = best_c
            opx[x, y] = (mapped[0], mapped[1], mapped[2], 255)

    # Verify color budget
    used = Counter()
    for y in range(h):
        for x in range(w):
            r, g, b, a = opx[x, y]
            if a == 255:
                used[(r, g, b)] += 1
    if len(used) > max_colors:
        raise ValueError(f"Palette exceeded max_colors={max_colors}: got {len(used)}")
    return out


def crop_and_place_on_canvas(
    rgba: Image.Image,
    canvas_w: Optional[int] = None,
    canvas_h: int = 122,
    baseline: int = 121,
) -> Image.Image:
    """Trim transparent margins and place sprite centered horizontally with feet on baseline."""
    bbox = rgba.getbbox()
    if bbox is None:
        raise ValueError("Empty sprite after segmentation")
    trimmed = rgba.crop(bbox)
    tw, th = trimmed.size
    cw = max(tw, canvas_w) if canvas_w is not None else tw
    ch = max(th, canvas_h)
    ox = (cw - tw) // 2
    oy = baseline - th + 1
    if oy < 0:
        ch = th
        oy = 0
    canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    canvas.paste(trimmed, (ox, oy), trimmed)
    return canvas


def make_breathe_frame(idle0: Image.Image, drop_row: int) -> Image.Image:
    """STYLE.md 2-frame breathing: remove 1 torso row, drop everything above by 1 px, anchor feet."""
    w, h = idle0.size
    px = idle0.load()
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()

    # Rows below drop_row stay anchored at exact same y
    for y in range(drop_row + 1, h):
        for x in range(w):
            opx[x, y] = px[x, y]

    # Rows [0 .. drop_row - 1] shift down by 1 pixel to [1 .. drop_row]
    for y in range(drop_row):
        for x in range(w):
            opx[x, y + 1] = px[x, y]

    # Ensure zero orphan pixels at the seam
    fg = {(x, y) for y in range(h) for x in range(w) if opx[x, y][3] == 255}
    for (x, y) in list(fg):
        n4 = sum(1 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)) if (x + dx, y + dy) in fg)
        if n4 == 0:
            opx[x, y] = (0, 0, 0, 0)
    return out


def load_font(size: int, bold: bool = False):
    for p in (
        "C:/Windows/Fonts/msyhbd.ttc" if bold else "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/consola.ttf",
    ):
        if Path(p).exists():
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def build_compare_sheet(
    raw_video_crop: Image.Image,
    native_ref: Image.Image,
    idle0: Image.Image,
    idle1: Image.Image,
    out_path: Path,
    scale: int = 8,
) -> Path:
    """Build 8x nearest-neighbor comparison sheet on dark and light backgrounds (2 rows x 4 cols)."""
    # Match display cell height to max sprite height (122 px * 8 = 976 px)
    ref_h = max(native_ref.height, idle0.height, idle1.height)
    cell_w = max(native_ref.width, idle0.width, idle1.width) * scale
    cell_h = ref_h * scale

    # Scale raw video crop cleanly to match idle0 visual scale (same height = idle0 tight height * scale)
    raw_rgb = raw_video_crop.convert("RGBA")
    raw_scale = cell_h / raw_rgb.height
    raw_w = min(cell_w, int(round(raw_rgb.width * raw_scale)))
    raw_h = int(round(raw_rgb.height * (raw_w / raw_rgb.width)))
    raw_disp = raw_rgb.resize((raw_w, raw_h), Image.BILINEAR)

    def up8(im: Image.Image) -> Image.Image:
        return im.convert("RGBA").resize((im.width * scale, im.height * scale), Image.NEAREST)

    cols = [
        ("原视频帧 (BV1241 01.4s)", raw_disp),
        (f"native-ref.png ({native_ref.width}×{native_ref.height})", up8(native_ref)),
        (f"idle-0 ({idle0.width}×{idle0.height})", up8(idle0)),
        (f"idle-1 呼吸帧 ({idle1.width}×{idle1.height})", up8(idle1)),
    ]

    pad = 24
    header_h = 44
    title_h = 64
    row_h = cell_h + header_h + pad

    total_w = len(cols) * (cell_w + pad) + pad
    total_h = title_h + 2 * row_h + pad
    canvas = Image.new("RGB", (total_w, total_h), (24, 22, 34))
    draw = ImageDraw.Draw(canvas)
    f_title = load_font(28, bold=True)
    f_col = load_font(22, bold=True)

    draw.text(
        (pad, 14),
        f"Task A2 大氖猫待机对照图（{scale}× 最近邻放大 · 深色/浅色双背景）",
        fill=(248, 242, 255),
        font=f_title,
    )

    row_specs = [
        ("深色背景", (28, 26, 40), (240, 236, 255)),
        ("浅色背景", (236, 238, 245), (34, 30, 52)),
    ]

    for r_idx, (r_label, bg_col, text_col) in enumerate(row_specs):
        y0 = title_h + r_idx * row_h
        for c_idx, (c_label, disp) in enumerate(cols):
            x0 = pad + c_idx * (cell_w + pad)
            # Header bar
            draw.rectangle([x0, y0, x0 + cell_w, y0 + header_h], fill=(42, 38, 62))
            draw.text((x0 + 10, y0 + 8), f"{c_label} · {r_label}", fill=(245, 240, 255), font=f_col)
            # Sprite viewport
            vy = y0 + header_h
            draw.rectangle([x0, vy, x0 + cell_w, vy + cell_h], fill=bg_col, outline=(96, 88, 132), width=2)
            px = x0 + (cell_w - disp.width) // 2
            py = vy + cell_h - disp.height  # align all feet to bottom baseline!
            canvas.paste(disp, (px, py), disp)
            # Subtle baseline tick marks on left/right edges
            draw.line([(x0, vy + cell_h - 1), (x0 + 18, vy + cell_h - 1)], fill=(255, 110, 140), width=2)
            draw.line([(x0 + cell_w - 18, vy + cell_h - 1), (x0 + cell_w, vy + cell_h - 1)], fill=(255, 110, 140), width=2)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return out_path


def build_compare_feet(
    raw_video_im: Image.Image,
    ginfo: Dict,
    roi: Tuple[int, int, int, int],
    tight_bb: Tuple[int, int, int, int],
    idle0: Image.Image,
    out_path: Path,
    scale: int = 16,
) -> Path:
    """Build 16x close-up comparison of the feet/shoes region (raw video | restored idle-0)."""
    # Crop bottom 28 art pixels (socks + shoes + purple soles) centered horizontally around the feet
    fx0 = max(0, idle0.width // 2 - 22)
    fx1 = min(idle0.width, idle0.width // 2 + 23)
    fy0 = max(0, idle0.height - 28)
    fy1 = idle0.height
    feet_sp = idle0.crop((fx0, fy0, fx1, fy1))
    fw, fh = feet_sp.size

    # Map the exact same art-pixel rectangle back onto the raw video frame
    k0x = int((roi[0] - ginfo["ox"]) // ginfo["sx"])
    k0y = int((roi[1] - ginfo["oy"]) // ginfo["sy"])
    # idle0 placed trimmed tight_bb at (ox=0, oy=baseline - th + 1)
    th = tight_bb[3] - tight_bb[1]
    oy = 121 - th + 1
    ds_x0 = tight_bb[0] + fx0
    ds_x1 = tight_bb[0] + fx1
    ds_y0 = tight_bb[1] + (fy0 - oy)
    ds_y1 = tight_bb[1] + (fy1 - oy)
    vx0 = max(0, int(round(ginfo["ox"] + (k0x + ds_x0) * ginfo["sx"])))
    vy0 = max(0, int(round(ginfo["oy"] + (k0y + ds_y0) * ginfo["sy"])))
    vx1 = min(raw_video_im.width, int(round(ginfo["ox"] + (k0x + ds_x1) * ginfo["sx"])))
    vy1 = min(raw_video_im.height, int(round(ginfo["oy"] + (k0y + ds_y1) * ginfo["sy"])))

    raw_feet = raw_video_im.crop((vx0, vy0, vx1, vy1)).convert("RGBA")
    cell_w = fw * scale
    cell_h = fh * scale
    raw_disp = raw_feet.resize((cell_w, cell_h), Image.NEAREST)
    sp_disp = feet_sp.convert("RGBA").resize((cell_w, cell_h), Image.NEAREST)

    pad = 20
    title_h = 54
    header_h = 38
    row_h = cell_h + header_h + pad
    total_w = 2 * (cell_w + pad) + pad
    total_h = title_h + 2 * row_h + pad

    canvas = Image.new("RGB", (total_w, total_h), (24, 22, 34))
    draw = ImageDraw.Draw(canvas)
    f_title = load_font(24, bold=True)
    f_col = load_font(19, bold=True)
    draw.text(
        (pad, 12),
        f"脚部/鞋子 {scale}× 特写对照（原视频帧 BV1241 01.4s | 修复后 idle-0）",
        fill=(248, 242, 255),
        font=f_title,
    )

    for r_idx, (r_label, bg_col) in enumerate([("深色背景", (28, 26, 40)), ("浅色背景", (236, 238, 245))]):
        y0 = title_h + r_idx * row_h
        for c_idx, (c_label, disp) in enumerate([("原视频帧 (01.4s)", raw_disp), ("修复后 idle-0", sp_disp)]):
            x0 = pad + c_idx * (cell_w + pad)
            draw.rectangle([x0, y0, x0 + cell_w, y0 + header_h], fill=(42, 38, 62))
            draw.text((x0 + 10, y0 + 7), f"{c_label} · {r_label}", fill=(245, 240, 255), font=f_col)
            vy = y0 + header_h
            draw.rectangle([x0, vy, x0 + cell_w, vy + cell_h], fill=bg_col, outline=(96, 88, 132), width=2)
            canvas.paste(disp, (x0, vy), disp)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return out_path


def build_breathe_gif(
    idle0: Image.Image,
    idle1: Image.Image,
    out_path: Path,
    scale: int = 8,
    frame_ms: int = 650,
    bg_color: RGB = (30, 28, 44),
) -> Path:
    """Export 8x nearest-neighbor 650ms looping breathing GIF."""
    pad = 4
    cw = (idle0.width + pad * 2) * scale
    ch = (idle0.height + pad * 2) * scale

    frames = []
    for sp in (idle0, idle1):
        bg = Image.new("RGBA", (cw, ch), (*bg_color, 255))
        up = sp.convert("RGBA").resize((sp.width * scale, sp.height * scale), Image.NEAREST)
        bg.paste(up, (pad * scale, pad * scale), up)
        frames.append(bg.convert("RGB").quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(
        out_path,
        save_all=True,
        append_images=frames[1:],
        duration=frame_ms,
        loop=0,
        optimize=False,
    )
    return out_path


def run_task_a2_idle(config_path: Optional[Path] = None, debug: bool = False):
    """Execute Task A2: restore big cat idle-0/idle-1 from BV1241GzGEru @ 01.4s."""
    src_frame = Path("art/source/frames/BV1241GzGEru/001.4.png")
    native_ref_path = Path("G:/hz/codes/Logox/.superpowers/theater-refs/bv1jd/native-ref.png")
    out_dir = Path("art/source/big")
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. Measure grid specifically on BV1241GzGEru @ 01.4s character ROI (excluding left server rack)
    roi = (162, 500, 535, 1096)
    ginfo = fine_detect_grid(src_frame, roi=roi, coarse_min=3.5, coarse_max=5.0)
    print("Grid detected on BV1241GzGEru @ 01.4s:", json.dumps(ginfo, indent=2))

    # 2. Downsample to native 1x RGB
    im = Image.open(src_frame).convert("RGB")
    ds = downsample_interior_median(im, roi, ginfo["sx"], ginfo["sy"], ginfo["ox"], ginfo["oy"])
    if debug:
        ds.save(out_dir / "_ds_014.png")

    # 3. Closed-outline background segmentation with enclosed stage pockets
    # Coordinates in ds (88x140, shifted -5 in x compared to x0=140):
    # - rows 0..20 contain the top stage title sign ("删库也鼓掌")
    # - enclosed pockets where dark stage curtain/floor peeks inside hair/body/legs
    pocket_seeds = [
        (13, 69),   # upper-left hair curl loop pocket
        (74, 70),   # upper-right hair curl loop pocket
        (12, 88),   # left hair / left sleeve pocket
        (70, 108),  # right pocket between ruffle and tail
        (44, 116),  # between thighs (upper)
        (44, 122),  # between socks (mid)
        (44, 132),  # between shoes (lower)
    ]
    keep_pixels: List[Tuple[int, int]] = []
    drop_pixels: List[Tuple[int, int]] = []
    drop_row = 70  # lower chest-bow / sleeve torso row on final 122px canvas (feet & skirt 100% anchored)

    if config_path and config_path.exists():
        cfg = json.loads(config_path.read_text(encoding="utf-8"))
        pocket_seeds = [tuple(p) for p in cfg.get("pocket_seeds", pocket_seeds)]
        keep_pixels = [tuple(p) for p in cfg.get("keep_pixels", [])]
        drop_pixels = [tuple(p) for p in cfg.get("drop_pixels", [])]
        drop_row = int(cfg.get("breathe_drop_row", drop_row))

    rgba_raw = segment_closed_outline(
        ds,
        pocket_seeds=pocket_seeds,
        step_l1_thresh=58,
        keep_pixels=keep_pixels,
        drop_pixels=drop_pixels,
        protect_rows_top=20,
    )
    if debug:
        rgba_raw.save(out_dir / "_seg_raw.png")

    # 4. Quantize to canonical Neon Cat palette (<= 48 colors)
    rgba_q = quantize_to_palette(rgba_raw, palette=NEON_CAT_PALETTE, max_colors=48)

    # 5. Trim & align feet to baseline y = 121 on height=122 canvas
    idle0 = crop_and_place_on_canvas(rgba_q, canvas_w=None, canvas_h=122, baseline=121)
    idle0_path = out_dir / "idle-0.png"
    idle0.save(idle0_path)

    # 6. Generate 2-frame breathing sprite idle-1.png
    idle1 = make_breathe_frame(idle0, drop_row=drop_row)
    idle1_path = out_dir / "idle-1.png"
    idle1.save(idle1_path)

    # 7. Run check.py validation
    c0 = sprite_check.check_sprite(idle0_path, max_colors=48)
    c1 = sprite_check.check_sprite(idle1_path, max_colors=48)
    print("Check idle-0:", json.dumps(c0, indent=2))
    print("Check idle-1:", json.dumps(c1, indent=2))

    # 8. Build comparison sheet & breathing GIF
    # Crop raw video closely around the exact sprite bbox for 1:1 visual comparison
    tight_bb = rgba_raw.getbbox()
    k0x = int((roi[0] - ginfo["ox"]) // ginfo["sx"])
    k0y = int((roi[1] - ginfo["oy"]) // ginfo["sy"])
    vx0 = int(round(ginfo["ox"] + (k0x + tight_bb[0]) * ginfo["sx"]))
    vy0 = int(round(ginfo["oy"] + (k0y + tight_bb[1]) * ginfo["sy"]))
    vx1 = int(round(ginfo["ox"] + (k0x + tight_bb[2]) * ginfo["sx"]))
    vy1 = int(round(ginfo["oy"] + (k0y + tight_bb[3]) * ginfo["sy"]))
    raw_crop = im.crop((max(0, vx0 - 4), max(0, vy0 - 4), min(im.width, vx1 + 4), min(im.height, vy1 + 4)))

    native_ref = Image.open(native_ref_path).convert("RGBA")
    compare_path = build_compare_sheet(raw_crop, native_ref, idle0, idle1, out_dir / "compare-idle.png", scale=8)
    feet_path = build_compare_feet(im, ginfo, roi, tight_bb, idle0, out_dir / "compare-feet.png", scale=16)
    gif_path = build_breathe_gif(idle0, idle1, out_dir / "idle-breathe@8x.gif", scale=8, frame_ms=650)
    print(f"Saved {compare_path}, {feet_path}, and {gif_path}")


def main():
    parser = argparse.ArgumentParser(description="Restore pixel-art sprites from reference video frames.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_idle = sub.add_parser("idle", help="Run Task A2 big cat idle restoration")
    p_idle.add_argument("--config", type=Path, default=None, help="Optional JSON mask override config")
    p_idle.add_argument("--debug", action="store_true", help="Save intermediate debug PNGs")

    p_gen = sub.add_parser("restore", help="Generic single-frame restoration")
    p_gen.add_argument("--image", type=Path, required=True)
    p_gen.add_argument("--roi", type=str, required=True, help="x0,y0,x1,y1")
    p_gen.add_argument("--out", type=Path, required=True)
    p_gen.add_argument("--min-scale", type=float, default=3.0)
    p_gen.add_argument("--max-scale", type=float, default=12.0)
    p_gen.add_argument("--canvas-h", type=int, default=122)
    p_gen.add_argument("--baseline", type=int, default=121)
    p_gen.add_argument("--top-ignore", type=int, default=0)

    args = parser.parse_args()
    if args.cmd == "idle":
        run_task_a2_idle(config_path=args.config, debug=args.debug)
    elif args.cmd == "restore":
        roi = tuple(int(v.strip()) for v in args.roi.split(","))
        ginfo = fine_detect_grid(args.image, roi=roi, coarse_min=args.min_scale, coarse_max=args.max_scale)
        im = Image.open(args.image).convert("RGB")
        ds = downsample_interior_median(im, roi, ginfo["sx"], ginfo["sy"], ginfo["ox"], ginfo["oy"])
        rgba_raw = segment_closed_outline(ds, protect_rows_top=args.top_ignore)
        rgba_q = quantize_to_palette(rgba_raw)
        out_img = crop_and_place_on_canvas(rgba_q, canvas_h=args.canvas_h, baseline=args.baseline)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        out_img.save(args.out)
        res = sprite_check.check_sprite(args.out)
        print(json.dumps({"grid": ginfo, "check": res}, indent=2))


if __name__ == "__main__":
    main()
