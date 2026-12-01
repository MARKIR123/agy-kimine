#!/usr/bin/env python3
"""Full-batch SAM3 hybrid pixel-art restoration + pixel-editor handoff generator.

Pipeline per frame:
  1. Run SAM3 geometric box prompt on full-resolution video frame -> target character mask.
  2. Downsample mask onto measured native 1x pixel grid (coverage >= 0.50) -> core body mask.
  3. Clean interior enclosed background pockets & exterior touching background blocks
     (warm wood shelves, stage footlights/floor, subtitle bars, confetti).
  4. Reclaim 1px dark navy-plum outline (#1a1530 family) in the 1-art-pixel dilated ring around
     the cleaned body (strictly bordering true sprite fills; never reclaiming wood/footlights).
  5. Borrow occluded body parts from clean frames of the same character:
       - big/idle-0, idle-1: curved ahoge from BV1241 02.6s (occluded by title sign in 01.4s)
       - big/cheer-2: curved ahoge from BV1241 02.6s (occluded by title sign in 06.8s)
       - big/cry-0/1/2: bottom shoe soles y>=112 from BV1241 12.2s (off-screen in zoomed 11.x)
  6. Export editor handoff files (all under git-ignored art/source/):
       - Sprite:   art/source/<who>/<anim>-<n>.png
       - Ref:      art/source/edit/<who>/<anim>-<n>.ref.png  (same size/offset, un-matted quantized RGB + borrowed parts)
       - Diff:     art/source/edit/<who>/<anim>-<n>.diff.png (same size, transparent bg, RED=possible missing, YELLOW=suspected bg residue)
       - Manifest: art/source/edit/manifest.json
  7. Regenerate art/source/review-a3.png, art/source/scale-check.png, art/source/big/compare-idle.png,
     art/source/big/idle-breathe@8x.gif, and art/source/anim/<who>-<anim>@8x.gif; verify all via check.py.

Usage (run inside the `sam3` conda environment):
    X:/ProgramData/Anaconda3/envs/sam3/python.exe art/tools/sam_hybrid.py
"""

import argparse
import json
import sys
import time
from collections import deque
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple

import numpy as np
import torch
from PIL import Image, ImageDraw

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import restore
import restore_a3
import sam_mask
import check as sprite_check

from sam3.model_builder import build_sam3_image_model
from sam3.model.sam3_image_processor import Sam3Processor


FRAMES_DIR = Path("art/source/frames")
SOURCE_DIR = Path("art/source")
BIG_DIR = SOURCE_DIR / "big"
MINI_DIR = SOURCE_DIR / "mini"
EDIT_DIR = SOURCE_DIR / "edit"
ANIM_DIR = SOURCE_DIR / "anim"
REVIEW_PATH = SOURCE_DIR / "review-a3.png"
SCALE_CHECK_PATH = SOURCE_DIR / "scale-check.png"
MANIFEST_PATH = EDIT_DIR / "manifest.json"

RGB = Tuple[int, int, int]

# Documented 1px dark outline reclaim thresholds (#1a1530 / #1b142e / #29234e / #34234e family)
OUTLINE_DARK_BG_MAX_LUMA = 48.0
OUTLINE_DARK_BG_MAX_CHAN = 84
OUTLINE_DARK_BG_MAX_R_MINUS_B = 10

OUTLINE_BRIGHT_BG_MAX_LUMA = 68.0
OUTLINE_BRIGHT_BG_MAX_CHAN = 108
OUTLINE_BRIGHT_BG_MAX_R_MINUS_B = 18

# Documented adaptive frame-palette thresholds (redmean perceptual RGB Euclidean distance sqrt(rgb_dist2))
PALETTE_ERR_THRESH = 42.0
PALETTE_MERGE_THRESH = 28.0
DEFAULT_BEFORE_DIR = Path("art/source/_backup/20261201_041418")
COLOR_CHECK_PATH = SOURCE_DIR / "color-check.png"


def is_reclaim_outline_dark_bg(c: RGB) -> bool:
    """#1a1530-family cool dark navy-plum 1px outline on dark stage frames (BV1241)."""
    r, g, b = c
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    return (
        luma <= OUTLINE_DARK_BG_MAX_LUMA
        and max(r, g, b) <= OUTLINE_DARK_BG_MAX_CHAN
        and (r - b) <= OUTLINE_DARK_BG_MAX_R_MINUS_B
    )


def is_reclaim_outline_bright_bg(c: RGB) -> bool:
    """#1a1530-family cool dark navy-plum 1px outline on bright market frames (BV1jd)."""
    r, g, b = c
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    return (
        luma <= OUTLINE_BRIGHT_BG_MAX_LUMA
        and max(r, g, b) <= OUTLINE_BRIGHT_BG_MAX_CHAN
        and (r - b) <= OUTLINE_BRIGHT_BG_MAX_R_MINUS_B
    )


def is_warm_wood_shelf(c: RGB, allow_gold_trim: bool = True) -> bool:
    """Warm tan/orange-brown market shelf wood or red price sign (protects dress gold trim when allow_gold_trim=True)."""
    r, g, b = c
    # Protect Neon Cat's bright gold stars & skirt trim inside torso/dress (#f6d87a: r>=225, g>=190, b>=90, r-g<=36)
    if allow_gold_trim and r >= 225 and g >= 190 and b >= 90 and (r - g) <= 36:
        return False
    # Warm wood / yellow-tan shelf / orange-peach shelf highlight (#f9c28f, #ce8a4b, #f6d87a on outer shelf)
    if r >= 100 and (r - b) >= 34 and g >= 50 and b <= 168:
        return True
    if r >= 155 and g <= 100 and b <= 90 and (r - b) >= 60:
        return True
    return False


def is_market_wall_stripe(c: RGB) -> bool:
    """Muted lilac-gray/pastel-white market stall wall stripes in BV1jdyyzUEsb."""
    r, g, b = c
    if 155 <= r <= 228 and 140 <= g <= 216 and 185 <= b <= 252 and (b - r) <= 38 and (r - g) <= 26:
        return True
    return False


def is_stage_footlight_or_floor(c: RGB) -> bool:
    """Warm brown/amber stage floor, footlights, or dusty pink floor molding in BV1241."""
    r, g, b = c
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    if luma <= 155 and (r - b) >= 14 and r >= 55 and g >= 35:
        return True
    if restore.is_stage_floor_molding(c):
        return True
    return False


def is_banner_white_or_text(c: RGB) -> bool:
    """Top stage subtitle/sign bar in BV1241 (warm white/cream panel + orange/brown text)."""
    r, g, b = c
    if r >= 205 and g >= 195 and b >= 185 and (b - g) <= 14:
        return True
    if r >= 170 and g >= 90 and b <= 115 and (r - b) >= 60:
        return True
    if r >= g >= b and (r - b) >= 14 and r <= 120:
        return True
    return False


def is_true_sprite_fill(c: RGB, mode: str) -> bool:
    """True interior sprite fill pixel (hair/ear/skin/white/gold/navy), never background."""
    if mode == "bright_bg":
        if is_warm_wood_shelf(c) or is_market_wall_stripe(c):
            return False
        return (
            restore.is_neon_sprite_chroma(c)
            or restore.is_sprite_pink_ear(c)
            or restore.is_sprite_peach_skin(c)
            or restore.is_pure_sprite_white(c)
            or restore.is_cool_navy_garment(c)
        )
    else:
        if is_stage_footlight_or_floor(c):
            return False
        return restore.is_bright_sprite_color(c) or restore.is_cool_navy_garment(c)


def sample_grid_rgb_and_cov(
    pil_img: Image.Image,
    mask_hw: np.ndarray,
    ginfo: Dict,
    k0x: int,
    k0y: int,
    gw: int,
    gh: int,
) -> Tuple[Image.Image, np.ndarray]:
    """Sample gw x gh unquantized cell-center RGB AND exact SAM3 mask coverage ratio."""
    W, H = pil_img.size
    rgb = pil_img.convert("RGB")
    px = rgb.load()
    sx, sy = ginfo["sx"], ginfo["sy"]
    ox, oy = ginfo["ox"], ginfo["oy"]
    dx_list = (-0.14 * sx, 0.0, 0.14 * sx)
    dy_list = (-0.14 * sy, 0.0, 0.14 * sy)

    ds_rgb = Image.new("RGB", (gw, gh), (0, 0, 0))
    opx = ds_rgb.load()
    cov = np.zeros((gh, gw), dtype=np.float32)

    for iy in range(gh):
        ky = k0y + iy
        vy0 = max(0, int(round(oy + ky * sy)))
        vy1 = min(H, int(round(oy + (ky + 1) * sy)))
        cy = oy + (ky + 0.5) * sy
        sample_ys = [max(0, min(H - 1, int(round(cy + d)))) for d in dy_list]
        for ix in range(gw):
            kx = k0x + ix
            vx0 = max(0, int(round(ox + kx * sx)))
            vx1 = min(W, int(round(ox + (kx + 1) * sx)))
            if vx1 > vx0 and vy1 > vy0:
                cov[iy, ix] = float(mask_hw[vy0:vy1, vx0:vx1].mean())
            cx = ox + (kx + 0.5) * sx
            sample_xs = [max(0, min(W - 1, int(round(cx + d)))) for d in dx_list]
            rs, gs, bs = [], [], []
            for svy in sample_ys:
                for svx in sample_xs:
                    r, g, b = px[svx, svy]
                    rs.append(r)
                    gs.append(g)
                    bs.append(b)
            rs.sort()
            gs.sort()
            bs.sort()
            m = len(rs) // 2
            opx[ix, iy] = (rs[m], gs[m], bs[m])
    return ds_rgb, cov


def clean_and_reclaim_hybrid(
    ds_rgb: Image.Image,
    cov: np.ndarray,
    mode: str,
    cov_thresh: float = 0.50,
    has_top_banner: bool = False,
    auto_pockets: bool = True,
    extra_pocket_fracs: Optional[Sequence[Tuple[float, float]]] = None,
) -> Tuple[np.ndarray, np.ndarray]:
    """Run Steps 2 & 3 of the SAM3 hybrid algorithm on (ds_rgb, cov).

    1. Start with sam_body = (cov >= cov_thresh).
    2. Peel exterior background artifacts touching the outside of sam_body (warm wood shelves,
       market walls, stage footlights/floor, top subtitle banner).
    3. Open enclosed dark stage-curtain pockets inside hair curls & between legs on dark_bg
       (only removing pixels strictly inside non-garment dark pockets, keeping 1px outline intact).
    4. Dilate cleaned_body by 1 art pixel (8-neighbor ring) and reclaim ONLY #1a1530-family dark
       outline pixels bordering true sprite fills.
    5. Keep largest 8-connected component & strip 4-connected 1px orphans.

    Returns (final_mask_bool_hw, cleaned_body_bool_hw).
    """
    gh, gw = cov.shape
    px = ds_rgb.load()
    body = (cov >= cov_thresh).copy()

    # Step A: Peel exterior background blocks connected to the outside of sam_body
    # Build exterior distance-0 queue (all pixels outside body)
    outside = ~body
    q: deque = deque()
    for y in range(gh):
        for x in range(gw):
            if outside[y, x]:
                q.append((x, y))

    # Determine vertical & horizontal bounds of body for top-banner / bottom-footlight / outer-shelf checks
    ys_b, xs_b = np.where(body)
    if len(ys_b) == 0:
        return body, body
    by0, by1 = int(ys_b.min()), int(ys_b.max())
    bx0_all, bx1_all = int(xs_b.min()), int(xs_b.max())
    bh = max(1, by1 - by0 + 1)
    bw_all = max(1, bx1_all - bx0_all + 1)

    def is_peelable_exterior(x: int, y: int) -> bool:
        c = px[x, y]
        if mode == "bright_bg":
            # Only protect gold trim inside torso/dress x in [20%..80%]; outer far-right/left yellow is wooden shelf!
            in_dress_x = (bx0_all + int(bw_all * 0.20)) <= x <= (bx1_all - int(bw_all * 0.20))
            if is_warm_wood_shelf(c, allow_gold_trim=in_dress_x) or is_market_wall_stripe(c):
                return True
            # Bright white stall wall touching top half exterior (keep white socks/blouse in lower half)
            if y < by0 + int(bh * 0.48) and restore.is_pure_sprite_white(c):
                return True
            # Soft warm-brown shelf outline touching exterior wood (not cool navy-plum outline)
            r, g, b = c
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            if luma <= 125 and (r - b) >= 24:
                return True
            return False
        else:
            if is_stage_footlight_or_floor(c):
                return True
            # Peel ONLY genuinely warm brown/amber footlight pixels at bottom (r >= b + 6),
            # NEVER cool navy/indigo shoe uppers (where b > r)!
            r, g, b = c
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            if y >= by1 - 8 and luma <= 72 and (r - b) >= 6:
                return True
            # Top white subtitle banner touching top edge of body
            if has_top_banner and y <= by0 + 12 and is_banner_white_or_text(c) and not restore.is_neon_sprite_chroma(c):
                return True
            return False

    while q:
        x, y = q.popleft()
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < gw and 0 <= ny < gh and body[ny, nx]:
                if is_peelable_exterior(nx, ny):
                    body[ny, nx] = False
                    outside[ny, nx] = True
                    q.append((nx, ny))

    # Step B: Open enclosed background pockets inside body (hair curls & between legs)
    # Only on dark_bg (bright_bg SAM3 masks already keep leg gap clean, or open pastel wall pockets)
    if auto_pockets:
        if mode == "dark_bg":
            bright = [[restore.is_bright_sprite_color(px[x, y]) for x in range(gw)] for y in range(gh)]
            near_bright = [[False] * gw for _ in range(gh)]
            for y in range(gh):
                for x in range(gw):
                    if not bright[y][x]:
                        continue
                    for dy in (-1, 0, 1):
                        ny = y + dy
                        if 0 <= ny < gh:
                            for dx in (-1, 0, 1):
                                nx = x + dx
                                if 0 <= nx < gw:
                                    near_bright[ny][nx] = True
            # A pixel inside body is a dark stage-curtain pocket interior ONLY outside the face/head/torso core:
            # NEVER punch holes inside the face/eyes/mouth/blush/inner-ears (by0 + 0.08*bh .. by0 + 0.68*bh, center x)!
            # Stage floor/footlights ONLY exist at leg/shoe level (y >= by0 + 0.78*bh).
            pocket_q: deque = deque()
            is_pocket = np.zeros((gh, gw), dtype=bool)
            bx0, bx1 = int(xs_b.min()), int(xs_b.max())
            bw = max(1, bx1 - bx0 + 1)

            def is_protected_body_core(px_x: int, px_y: int) -> bool:
                # Protect entire face/eyes/mouth/ears/bangs + central torso/skirt/bow interior
                in_face_head = (
                    by0 + int(bh * 0.06) <= px_y <= by0 + int(bh * 0.66)
                    and bx0 + int(bw * 0.16) <= px_x <= bx1 - int(bw * 0.16)
                )
                in_skirt_core = (
                    by0 + int(bh * 0.45) <= px_y <= by0 + int(bh * 0.80)
                    and bx0 + int(bw * 0.22) <= px_x <= bx1 - int(bw * 0.22)
                )
                return in_face_head or in_skirt_core

            for y in range(by0 + 2, by1 + 1):
                for x in range(gw):
                    if not body[y, x] or is_protected_body_core(x, y):
                        continue
                    c = px[x, y]
                    if bright[y][x] or restore.is_cool_navy_garment(c):
                        continue
                    r, g, b = c
                    luma = 0.299 * r + 0.587 * g + 0.114 * b
                    # Stage floor/footlight pockets ONLY in leg/shoe zone (y >= 78% of body height)
                    if y >= by0 + int(bh * 0.78) and is_stage_footlight_or_floor(c):
                        is_pocket[y, x] = True
                        pocket_q.append((x, y))
                    elif (not near_bright[y][x]) and luma <= 68 and (r - g) >= 4:
                        # Deep stage curtain pocket in outer hair curls / leg gap (>=2px away from bright fills)
                        is_pocket[y, x] = True
                        pocket_q.append((x, y))

            # Also seed optional explicit normalized pocket points (x_frac, y_frac) relative to body bbox
            if extra_pocket_fracs:
                for (fx, fy) in extra_pocket_fracs:
                    sx_p = bx0 + int(round(fx * bw))
                    sy_p = by0 + int(round(fy * bh))
                    if (
                        0 <= sx_p < gw and 0 <= sy_p < gh
                        and body[sy_p, sx_p]
                        and not bright[sy_p][sx_p]
                        and not is_protected_body_core(sx_p, sy_p)
                    ):
                        if not is_pocket[sy_p, sx_p]:
                            is_pocket[sy_p, sx_p] = True
                            pocket_q.append((sx_p, sy_p))

            # Flood-fill pockets strictly stopping at bright fills, 1px dark outlines bordering bright, cool navy, and protected face/torso core
            while pocket_q:
                x, y = pocket_q.popleft()
                c0 = px[x, y]
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = x + dx, y + dy
                    if not (0 <= nx < gw and 0 <= ny < gh):
                        continue
                    if is_pocket[ny, nx] or not body[ny, nx] or is_protected_body_core(nx, ny):
                        continue
                    c1 = px[nx, ny]
                    if bright[ny][nx] or restore.is_cool_navy_garment(c1):
                        continue
                    if is_reclaim_outline_dark_bg(c1) and near_bright[ny][nx]:
                        continue
                    if restore.rgb_l1(c0, c1) <= 52 or (ny >= by0 + int(bh * 0.78) and is_stage_footlight_or_floor(c1)):
                        is_pocket[ny, nx] = True
                        pocket_q.append((nx, ny))

            body[is_pocket] = False
        else:
            # bright_bg: open enclosed bright market wall pockets between legs/hair
            bx0, bx1 = int(xs_b.min()), int(xs_b.max())
            bw = max(1, bx1 - bx0 + 1)
            if extra_pocket_fracs:
                pq = deque()
                is_pocket = np.zeros((gh, gw), dtype=bool)
                for (fx, fy) in extra_pocket_fracs:
                    sx_p = bx0 + int(round(fx * bw))
                    sy_p = by0 + int(round(fy * bh))
                    if 0 <= sx_p < gw and 0 <= sy_p < gh and body[sy_p, sx_p]:
                        c = px[sx_p, sy_p]
                        if not is_true_sprite_fill(c, "bright_bg") and not is_reclaim_outline_bright_bg(c):
                            is_pocket[sy_p, sx_p] = True
                            pq.append((sx_p, sy_p))
                while pq:
                    x, y = pq.popleft()
                    for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < gw and 0 <= ny < gh and body[ny, nx] and not is_pocket[ny, nx]:
                            c1 = px[nx, ny]
                            if not is_true_sprite_fill(c1, "bright_bg") and not is_reclaim_outline_bright_bg(c1):
                                is_pocket[ny, nx] = True
                                pq.append((nx, ny))
                body[is_pocket] = False

    # Keep main 8-connected body before outline reclaim so stray specks don't grow outlines
    body = keep_main_component_and_strip_orphans_mask(body)
    cleaned_body = body.copy()

    # Step C: Reclaim 1px dark outline (#1a1530 family) in 1-art-pixel 8-neighbor ring around cleaned_body
    final = cleaned_body.copy()
    outline_fn = is_reclaim_outline_bright_bg if mode == "bright_bg" else is_reclaim_outline_dark_bg

    for y in range(gh):
        for x in range(gw):
            if cleaned_body[y, x]:
                continue
            c = px[x, y]
            if not outline_fn(c):
                continue
            # Require 8-adjacency to a TRUE sprite fill inside cleaned_body (never dark curtain/footlight)
            adj_fill = False
            for dy in (-1, 0, 1):
                ny = y + dy
                if 0 <= ny < gh:
                    for dx in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx = x + dx
                        if 0 <= nx < gw and cleaned_body[ny, nx]:
                            if is_true_sprite_fill(px[nx, ny], mode):
                                adj_fill = True
                                break
                    if adj_fill:
                        break
            if adj_fill:
                final[y, x] = True

    # Final topological hygiene: 1 connected component, 0 4-connected orphans
    final = keep_main_component_and_strip_orphans_mask(final)
    return final, cleaned_body


def keep_main_component_and_strip_orphans_mask(mask: np.ndarray) -> np.ndarray:
    """Keep largest 8-connected component and remove any 4-connected orphan pixels."""
    gh, gw = mask.shape
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return mask
    opaque = set(zip(xs.tolist(), ys.tolist()))
    visited = set()
    comps = []
    for start in opaque:
        if start in visited:
            continue
        q = deque([start])
        visited.add(start)
        comp = []
        while q:
            cx, cy = q.popleft()
            comp.append((cx, cy))
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nb = (cx + dx, cy + dy)
                    if nb in opaque and nb not in visited:
                        visited.add(nb)
                        q.append(nb)
        comps.append(comp)
    comps.sort(key=len, reverse=True)
    fg = set(comps[0])

    changed = True
    while changed:
        changed = False
        drop = [
            (x, y) for (x, y) in fg
            if sum(1 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)) if (x + dx, y + dy) in fg) == 0
        ]
        if drop:
            for p in drop:
                fg.remove(p)
            changed = True

    out = np.zeros((gh, gw), dtype=bool)
    for (x, y) in fg:
        out[y, x] = True
    return out


def build_diff_hint_layer(
    ds_rgb: Image.Image,
    cov: np.ndarray,
    final_mask: np.ndarray,
    sam_body: np.ndarray,
    mode: str,
    ignore_top_y: int = 0,
    ignore_bottom_y: Optional[int] = None,
    borrowed_mask: Optional[np.ndarray] = None,
) -> Tuple[Image.Image, int, int]:
    """Build 1x transparent diff hint PNG for the pixel editor:
      - RED (255, 0, 0, 255): transparent pixels outside final_mask that might belong to the character
      - YELLOW (255, 220, 0, 255): opaque pixels inside final_mask suspected of being background residue
      - Everything else: transparent (0, 0, 0, 0).
    """
    gh, gw = final_mask.shape
    px = ds_rgb.load()
    diff_im = Image.new("RGBA", (gw, gh), (0, 0, 0, 0))
    dpx = diff_im.load()
    red_cnt = 0
    yel_cnt = 0

    outline_fn = is_reclaim_outline_bright_bg if mode == "bright_bg" else is_reclaim_outline_dark_bg
    y_lim = ignore_bottom_y if ignore_bottom_y is not None else gh

    # Precompute 1px dilated & eroded final_mask to identify outer rim
    pad = np.pad(final_mask, 1, mode="constant", constant_values=False)
    dil1 = (
        pad[:-2, :-2] | pad[:-2, 1:-1] | pad[:-2, 2:]
        | pad[1:-1, :-2] | pad[1:-1, 1:-1] | pad[1:-1, 2:]
        | pad[2:, :-2] | pad[2:, 1:-1] | pad[2:, 2:]
    )
    ero1 = (
        pad[1:-1, 1:-1] & pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:]
    )
    outer_rim = final_mask & (~ero1)

    for y in range(gh):
        if y < ignore_top_y or y >= y_lim:
            continue
        for x in range(gw):
            if borrowed_mask is not None and borrowed_mask[y, x]:
                continue
            c = px[x, y]
            if not final_mask[y, x]:
                # Candidate missing character pixel (only within 1px of final sprite or with SAM3 cov >= 0.30)
                if dil1[y, x]:
                    # Adjacent to current sprite: flag if it looks like saturated sprite fill or SAM3 partial coverage
                    is_cand_missing = False
                    if cov[y, x] >= 0.35 and is_true_sprite_fill(c, mode):
                        is_cand_missing = True
                    elif mode == "bright_bg" and restore.is_neon_sprite_chroma(c) and not is_market_wall_stripe(c):
                        is_cand_missing = True
                    elif mode == "dark_bg" and restore.is_neon_sprite_chroma(c) and cov[y, x] >= 0.20:
                        is_cand_missing = True
                    if is_cand_missing:
                        dpx[x, y] = (255, 0, 0, 255)
                        red_cnt += 1
            else:
                # Candidate background residue inside final_mask
                is_suspected_bg = False
                if outer_rim[y, x]:
                    if mode == "bright_bg":
                        if is_warm_wood_shelf(c) or is_market_wall_stripe(c):
                            is_suspected_bg = True
                        elif cov[y, x] < 0.30 and not outline_fn(c) and not is_true_sprite_fill(c, mode):
                            is_suspected_bg = True
                    else:
                        if is_stage_footlight_or_floor(c):
                            is_suspected_bg = True
                        elif cov[y, x] < 0.30 and not outline_fn(c) and not is_true_sprite_fill(c, mode):
                            is_suspected_bg = True
                if is_suspected_bg:
                    dpx[x, y] = (255, 220, 0, 255)
                    yel_cnt += 1

    return diff_im, red_cnt, yel_cnt


def quantize_rgb_full(ds_rgb: Image.Image, palette: Sequence[RGB] = restore.NEON_CAT_PALETTE) -> Image.Image:
    """Quantize an opaque RGB grid image to the given frame palette (full alpha=255) for .ref.png."""
    rgba = ds_rgb.convert("RGBA")
    return restore.quantize_to_palette(rgba, palette=palette, max_colors=max(48, len(palette)))


def quantize_bundle_adaptive(
    ds_rgb: Image.Image,
    fg_mask: np.ndarray,
    max_colors: int = 48,
    err_thresh: float = PALETTE_ERR_THRESH,
    merge_thresh: float = PALETTE_MERGE_THRESH,
) -> Tuple[Image.Image, Image.Image, List[RGB], List[Tuple[RGB, int]]]:
    """Build adaptive per-frame palette (base idle palette + frame-specific colors <= max_colors)
    and quantize BOTH sprite and full un-matted .ref.png with the exact same palette.
    """
    frame_pal, extra_swatches = restore.build_adaptive_frame_palette(
        ds_rgb,
        fg_mask,
        base_palette=restore.NEON_CAT_PALETTE,
        max_colors=max_colors,
        err_thresh=err_thresh,
        merge_thresh=merge_thresh,
    )
    # Quantize ref_q using full base + extra_swatches so background pixels in .ref.png also map smoothly
    # while every foreground pixel uses strictly frame_pal (<= max_colors)
    ref_pal = list(frame_pal)
    for c in restore.NEON_CAT_PALETTE:
        if c not in ref_pal:
            ref_pal.append(c)

    ref_q = quantize_rgb_full(ds_rgb, palette=ref_pal)
    # Quantize foreground sprite strictly with frame_pal (<= max_colors)
    gh, gw = fg_mask.shape
    raw_fg = Image.new("RGBA", (gw, gh), (0, 0, 0, 0))
    dpx = ds_rgb.load()
    fpx = raw_fg.load()
    for y in range(gh):
        for x in range(gw):
            if fg_mask[y, x]:
                r, g, b = dpx[x, y]
                fpx[x, y] = (r, g, b, 255)
    sp_q = restore.quantize_to_palette(raw_fg, palette=frame_pal, max_colors=max_colors)
    # Keep .ref.png opaque pixels 100% identical to sp_q on every foreground pixel
    spx = sp_q.load()
    rpx = ref_q.load()
    for y in range(gh):
        for x in range(gw):
            if spx[x, y][3] == 255:
                rpx[x, y] = spx[x, y]
    return sp_q, ref_q, frame_pal, extra_swatches


def apply_mask_to_quantized(ref_q: Image.Image, mask: np.ndarray) -> Image.Image:
    """Apply boolean mask to quantized RGBA image to obtain clean binary-alpha sprite."""
    gh, gw = mask.shape
    out = Image.new("RGBA", (gw, gh), (0, 0, 0, 0))
    rpx = ref_q.load()
    opx = out.load()
    for y in range(gh):
        for x in range(gw):
            if mask[y, x]:
                r, g, b, _ = rpx[x, y]
                opx[x, y] = (r, g, b, 255)
    return out


def extract_ahoge_patch_from_sprite(wave0: Image.Image) -> Tuple[Image.Image, Tuple[int, int]]:
    """Extract clean curved ahoge patch from SAM3-restored big/wave_oh-0 (BV1241 02.6s).

    Returns (patch_rgba, root_center_in_patch) where patch spans from top of ahoge down to
    its stem root right above the head crown.
    """
    bb = wave0.getbbox()
    w, h = wave0.size
    px = wave0.load()
    # Find top y of ahoge (bb[1]) and scan 13 rows down in the central crown band
    y_top = bb[1]
    # Center x of ahoge stem at y_top + 10
    stem_xs = [x for x in range(w // 3, (2 * w) // 3) if px[x, min(h - 1, y_top + 10)][3] == 255]
    cx = (min(stem_xs) + max(stem_xs)) // 2 if stem_xs else w // 2
    x0 = max(0, cx - 8)
    x1 = min(w, cx + 14)
    y0 = y_top
    y1 = min(h, y_top + 13)
    patch = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
    ppx = patch.load()
    # Keep only the ahoge connected component inside (x0..x1, y0..y1) starting from top pixel
    top_pts = [(x, y0) for x in range(x0, x1) if px[x, y0][3] == 255]
    if not top_pts:
        return patch, (cx - x0, y1 - y0 - 1)
    q = deque(top_pts)
    vis = set(top_pts)
    while q:
        x, y = q.popleft()
        ppx[x - x0, y - y0] = px[x, y]
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                nx, ny = x + dx, y + dy
                if x0 <= nx < x1 and y0 <= ny < y1 and (nx, ny) not in vis and px[nx, ny][3] == 255:
                    vis.add((nx, ny))
                    q.append((nx, ny))
    # Root x at bottom row of patch
    bot_xs = [x for x in range(patch.width) if ppx[x, patch.height - 1][3] == 255]
    root_x = (min(bot_xs) + max(bot_xs)) // 2 if bot_xs else (cx - x0)
    return patch, (root_x, patch.height - 1)


def make_breathe_pair(sprite: Image.Image, ref: Image.Image, diff: Image.Image, drop_row: int) -> Tuple[Image.Image, Image.Image, Image.Image]:
    """Apply STYLE.md 1px torso-row breathe shift consistently to sprite, ref, and diff."""
    sp1 = restore.make_breathe_frame(sprite, drop_row=drop_row)
    w, h = ref.size

    def shift_img(im: Image.Image, fill_rgba: Tuple[int, int, int, int]) -> Image.Image:
        px = im.load()
        out = Image.new("RGBA", (w, h), fill_rgba)
        opx = out.load()
        for y in range(drop_row + 1, h):
            for x in range(w):
                opx[x, y] = px[x, y]
        for y in range(drop_row):
            for x in range(w):
                opx[x, y + 1] = px[x, y]
        # Fill top row y=0 from original row 0 for ref (opaque)
        if fill_rgba[3] == 255:
            for x in range(w):
                opx[x, 0] = px[x, 0]
        return out

    ref1 = shift_img(ref, (27, 20, 46, 255))
    diff1 = shift_img(diff, (0, 0, 0, 0))
    return sp1, ref1, diff1


def make_dragged_kick_pair(sprite: Image.Image, ref: Image.Image, diff: Image.Image) -> Tuple[Image.Image, Image.Image, Image.Image]:
    """Apply dragged kicking-legs transform consistently to sprite, ref, and diff."""
    sp1 = restore_a3.make_dragged_kick_alt(sprite)
    w, h = ref.size
    mid_x = w // 2

    def xform(im: Image.Image, is_ref: bool) -> Image.Image:
        px = im.load()
        out = im.copy() if is_ref else Image.new("RGBA", (w, h), (0, 0, 0, 0))
        opx = out.load()
        for y in range(1, 86):
            for x in range(w):
                if is_ref or px[x, y][3] > 0:
                    opx[x, y - 1] = px[x, y]
        for y in range(86, h):
            for x in range(w):
                if not is_ref and px[x, y][3] == 0:
                    continue
                ty = max(0, y - 2) if x < mid_x else min(h - 1, y + 1)
                opx[x, ty] = px[x, y]
        return out

    ref1 = xform(ref, is_ref=True)
    diff1 = xform(diff, is_ref=False)
    return sp1, ref1, diff1


def process_single_sam_frame(
    processor: Sam3Processor,
    frame_path: Path,
    grid_roi: Tuple[int, int, int, int],
    prompt_box: Sequence[int],
    mode: str,
    coarse: Tuple[float, float],
    fixed_scale: Optional[float] = None,
    cov_thresh: float = 0.50,
    has_top_banner: bool = False,
    extra_pocket_fracs: Optional[Sequence[Tuple[float, float]]] = None,
    prompt_text: Optional[str] = None,
    device: str = "cuda",
) -> Dict:
    """Run SAM3 + grid downsampling + hybrid outline reclaim on one video frame.

    Automatically falls back / compares with text("anime girl")+box if visual box-only
    returns a low-IoU partial mask (e.g. a single shoe or background poster).
    """
    pil_img = Image.open(frame_path).convert("RGB")
    if fixed_scale is not None:
        ginfo = restore.fine_detect_grid(
            frame_path, roi=grid_roi,
            coarse_min=fixed_scale - 0.15, coarse_max=fixed_scale + 0.15,
            fine_half=0.04, fine_step=0.002,
        )
    else:
        ginfo = restore.fine_detect_grid(
            frame_path, roi=grid_roi, coarse_min=coarse[0], coarse_max=coarse[1]
        )

    mask_hw, meta = sam_mask.predict_sam3_target_mask(
        processor=processor,
        pil_img=pil_img,
        prompt_box=prompt_box,
        prompt_text=prompt_text,
        device=device,
    )
    box_area = max(1.0, float((prompt_box[2] - prompt_box[0]) * (prompt_box[3] - prompt_box[1])))
    fill_ratio = float(mask_hw.sum()) / box_area
    # Guard against partial-box or hollow-mask failures (e.g. wave_oh-1 returning only 10% fill)
    if prompt_text is None and (meta.get("box_iou", 0.0) < 0.60 or fill_ratio < 0.32):
        for fallback_txt in ("anime girl", "anime cat girl"):
            try:
                m2, meta2 = sam_mask.predict_sam3_target_mask(
                    processor=processor,
                    pil_img=pil_img,
                    prompt_box=prompt_box,
                    prompt_text=fallback_txt,
                    device=device,
                )
                fr2 = float(m2.sum()) / box_area
                if meta2.get("box_iou", 0.0) >= 0.55 and fr2 > fill_ratio:
                    mask_hw, meta, fill_ratio = m2, meta2, fr2
            except Exception:
                pass

    ys, xs = np.where(mask_hw)
    sx, sy, ox, oy = ginfo["sx"], ginfo["sy"], ginfo["ox"], ginfo["oy"]
    # Add generous 12-cell margin around SAM3 mask so canvas placement + ref sampling never runs out of bounds
    k0x = int(np.floor((int(xs.min()) - ox) / sx)) - 12
    k1x = int(np.floor((int(xs.max()) - ox) / sx)) + 13
    k0y = int(np.floor((int(ys.min()) - oy) / sy)) - 14
    k1y = int(np.floor((int(ys.max()) - oy) / sy)) + 13
    gw, gh = k1x - k0x, k1y - k0y

    ds_rgb, cov = sample_grid_rgb_and_cov(pil_img, mask_hw, ginfo, k0x, k0y, gw, gh)
    final_mask, cleaned_body = clean_and_reclaim_hybrid(
        ds_rgb, cov, mode=mode, cov_thresh=cov_thresh,
        has_top_banner=has_top_banner, extra_pocket_fracs=extra_pocket_fracs,
    )
    return {
        "pil_img": pil_img,
        "ginfo": ginfo,
        "mask_hw": mask_hw,
        "meta": meta,
        "k0x": k0x,
        "k0y": k0y,
        "ds_rgb": ds_rgb,
        "cov": cov,
        "final_mask": final_mask,
        "sam_body": cleaned_body,
        "mode": mode,
    }


def clean_cheer2_confetti_rgb(ds_rgb: Image.Image) -> Image.Image:
    """Clean vivid green/cyan/bright-yellow falling confetti dots on cheer-2 (06.8s) BEFORE
    adaptive palette building, so confetti never steals frame-specific palette slots and
    pink open-mouth / cheek-blush pixels are never harmed.
    """
    out = ds_rgb.copy()
    w, h = out.size
    px = out.load()

    def is_confetti_rgb(x: int, y: int, c: RGB) -> bool:
        r, g, b = c
        # Protect Gemini 4-point cyan star hairpin on upper-right head (x=50..72, y=18..42)
        if 50 <= x <= 72 and 18 <= y <= 42:
            return False
        # Protect gold skirt stars/trim (x=24..68, y=76..98)
        if 24 <= x <= 68 and 76 <= y <= 98:
            # Still remove green/cyan confetti on skirt
            if (g >= r + 14 and g >= 160) or (b >= r + 25 and g >= 175):
                return True
            return False
        # Green/mint confetti (never present anywhere on Neon Cat's face/hair/clothes)
        if g >= r + 10 and g >= 150 and g >= b - 35:
            return True
        # Cyan/sky-blue confetti on face, mouth, collar, hand, socks, hair
        if b >= r + 24 and g >= 175 and r <= 195:
            return True
        # Bright yellow/orange confetti strictly on face/hand/hair/socks (outside skirt stars)
        if r >= 205 and g >= 165 and b <= 135 and (r - b) >= 75 and (g - b) >= 40:
            if y < 76 or y >= 98 or x < 24 or x > 68:
                return True
        return False

    for _ in range(3):
        updates = []
        for y in range(18, min(h, 124)):
            for x in range(4, min(w, 90)):
                c = px[x, y]
                if is_confetti_rgb(x, y, c):
                    nbs = []
                    for dy in (-2, -1, 0, 1, 2):
                        ny = y + dy
                        if 0 <= ny < h:
                            for dx in (-2, -1, 0, 1, 2):
                                if dx == 0 and dy == 0:
                                    continue
                                nx = x + dx
                                if 0 <= nx < w:
                                    nc = px[nx, ny]
                                    if not is_confetti_rgb(nx, ny, nc):
                                        nbs.append(nc)
                    if nbs:
                        rs = sorted(p[0] for p in nbs)
                        gs = sorted(p[1] for p in nbs)
                        bs = sorted(p[2] for p in nbs)
                        m = len(nbs) // 2
                        updates.append((x, y, (rs[m], gs[m], bs[m])))
        for x, y, col in updates:
            px[x, y] = col
        if not updates:
            break
    return out


def place_bundle_on_canvas(
    res: Dict,
    canvas_w: int,
    canvas_h: int,
    baseline: int,
    dx: int = 0,
    dy: int = 0,
    ignore_top_y: int = 0,
    ignore_bottom_y: Optional[int] = None,
    max_colors: int = 48,
    pre_clean_cheer2: bool = False,
) -> Dict:
    """Place sprite, aligned full-background .ref.png, and aligned .diff.png onto exact (canvas_w, canvas_h),
    using adaptive per-frame palette quantization (idle base + frame-specific eye/mouth/tear colors).
    """
    final_mask = res["final_mask"]
    ys, xs = np.where(final_mask)
    if len(xs) == 0:
        raise RuntimeError("Empty final mask")
    bx0, bx1 = int(xs.min()), int(xs.max()) + 1
    by0, by1 = int(ys.min()), int(ys.max()) + 1
    tw, th = bx1 - bx0, by1 - by0

    cw = max(canvas_w, tw)
    ch = max(canvas_h, th)
    ox = (cw - tw) // 2 + dx
    oy = baseline - th + 1 + dy
    ox = max(0, min(cw - tw, ox))
    oy = max(0, min(ch - th, oy))

    # Grid origin corresponding to final canvas (0, 0)
    canvas_k0x = res["k0x"] + bx0 - ox
    canvas_k0y = res["k0y"] + by0 - oy

    # Re-sample exact canvas-aligned RGB and coverage (guarantees .ref.png covers 100% of canvas with zero black gaps!)
    ds_c, cov_c = sample_grid_rgb_and_cov(res["pil_img"], res["mask_hw"], res["ginfo"], canvas_k0x, canvas_k0y, cw, ch)
    ds_raw_orig = ds_c.copy()
    if pre_clean_cheer2:
        ds_c = clean_cheer2_confetti_rgb(ds_c)

    # Map final_mask & sam_body into canvas coordinates
    mask_c = np.zeros((ch, cw), dtype=bool)
    body_c = np.zeros((ch, cw), dtype=bool)
    src_shift_x = ox - bx0
    src_shift_y = oy - by0
    gh, gw = final_mask.shape
    for y in range(gh):
        ny = y + src_shift_y
        if 0 <= ny < ch:
            for x in range(gw):
                nx = x + src_shift_x
                if 0 <= nx < cw:
                    mask_c[ny, nx] = final_mask[y, x]
                    body_c[ny, nx] = res["sam_body"][y, x]

    sprite, ref_q, frame_pal, extra_swatches = quantize_bundle_adaptive(
        ds_c, mask_c, max_colors=max_colors,
        err_thresh=PALETTE_ERR_THRESH, merge_thresh=PALETTE_MERGE_THRESH,
    )
    diff_im, red_cnt, yel_cnt = build_diff_hint_layer(
        ds_c, cov_c, mask_c, body_c, mode=res["mode"],
        ignore_top_y=ignore_top_y, ignore_bottom_y=ignore_bottom_y,
    )
    return {
        "sprite": sprite,
        "ref": ref_q,
        "diff": diff_im,
        "ds_rgb": ds_c,
        "ds_raw_orig": ds_raw_orig,
        "cov": cov_c,
        "mask": mask_c,
        "body": body_c,
        "red": red_cnt,
        "yellow": yel_cnt,
        "canvas_k0x": canvas_k0x,
        "canvas_k0y": canvas_k0y,
        "baseline": baseline + dy,
        "extra_swatches": extra_swatches,
        "frame_palette": frame_pal,
    }


def graft_ahoge_onto_bundle(
    bundle: Dict,
    ahoge_patch: Image.Image,
    ahoge_root: Tuple[int, int],
    mode: str,
    clear_top_smudge_x: Optional[Tuple[int, int]] = None,
    root_x_override: Optional[int] = None,
) -> Dict:
    """Borrow curved ahoge from BV1241 02.6s onto a banner-occluded frame (idle-0 or cheer-2),
    pasting onto BOTH sprite and ref, and updating diff so borrowed pixels aren't flagged yellow.
    """
    sp = bundle["sprite"].copy()
    ref = bundle["ref"].copy()
    w, h = sp.size
    spx = sp.load()
    rpx = ref.load()
    ppx = ahoge_patch.load()
    pw, ph = ahoge_patch.size

    # Locate head crown row (first row with >= 18 opaque pixels across the middle half)
    crown_y = 14
    for y in range(h):
        cnt = sum(1 for x in range(w // 4, (3 * w) // 4) if spx[x, y][3] == 255)
        if cnt >= 18:
            crown_y = y
            break

    # Find root x (either explicit or visible ahoge stump above crown_y)
    if root_x_override is not None:
        rx = root_x_override
    else:
        stump_xs = [x for x in range(w // 3, (2 * w) // 3) if spx[x, max(0, crown_y - 2)][3] == 255]
        rx = (min(stump_xs) + max(stump_xs)) // 2 if stump_xs else (w // 2 - 4)

    # Clear banner smudge strictly above crown_y between ears if specified
    if clear_top_smudge_x is not None:
        sx0, sx1 = clear_top_smudge_x
        for y in range(0, crown_y):
            for x in range(sx0, sx1):
                if 0 <= x < w:
                    spx[x, y] = (0, 0, 0, 0)

    # Paste ahoge patch onto both sprite and ref with its root landing right on (rx, crown_y)
    px0 = rx - ahoge_root[0]
    py0 = crown_y - ahoge_root[1]
    borrowed = np.zeros((h, w), dtype=bool)
    for y in range(ph):
        ty = py0 + y
        if 0 <= ty < h:
            for x in range(pw):
                tx = px0 + x
                if 0 <= tx < w and ppx[x, y][3] == 255:
                    spx[tx, ty] = ppx[x, y]
                    rpx[tx, ty] = ppx[x, y]
                    borrowed[ty, tx] = True

    sp = restore_a3.clean_orphans_and_keep_main(sp)
    mask_new = np.array([[sp.getpixel((x, y))[3] >= 128 for x in range(w)] for y in range(h)], dtype=bool)
    diff_im, red_cnt, yel_cnt = build_diff_hint_layer(
        bundle["ds_rgb"], bundle["cov"], mask_new, bundle["body"], mode=mode,
        ignore_top_y=crown_y, borrowed_mask=borrowed,
    )
    bundle["sprite"] = sp
    bundle["ref"] = ref
    bundle["diff"] = diff_im
    bundle["mask"] = mask_new
    bundle["red"] = red_cnt
    bundle["yellow"] = yel_cnt
    return bundle


def graft_cry_bundle(
    upper_res: Dict,
    full_bundle: Dict,
    canvas_w: int = 87,
    canvas_h: int = 122,
    baseline: int = 121,
    target_top_y: int = 3,
) -> Dict:
    """Place zoomed cry frame (11.0/11.4/11.8s) and borrow bottom shoe soles y>=111 from 12.2s
    onto BOTH sprite and ref, using adaptive per-frame palette quantization (<= 48 colors).
    """
    full_sp = full_bundle["sprite"]
    full_ref = full_bundle["ref"]

    # Trim upper bbox directly from upper_res mask
    ys_u, xs_u = np.where(upper_res["final_mask"])
    ubb = (int(xs_u.min()), int(ys_u.min()), int(xs_u.max()) + 1, int(ys_u.max()) + 1)
    uw, uh = ubb[2] - ubb[0], ubb[3] - ubb[1]

    def x_center_top_mask(m: np.ndarray, x0: int, y0: int, x1: int, y1: int) -> float:
        ymid = y0 + (y1 - y0) // 2
        xs = [x - x0 for y in range(y0, ymid) for x in range(x0, x1) if m[y, x]]
        return sum(xs) / max(1, len(xs))

    def x_center_top(im: Image.Image) -> float:
        px = im.load()
        xs = [x for y in range(im.height // 2) for x in range(im.width) if px[x, y][3] == 255]
        return sum(xs) / max(1, len(xs))

    ox = int(round(x_center_top(full_sp) - x_center_top_mask(upper_res["final_mask"], *ubb)))
    oy = target_top_y

    # Sample aligned upper ds_rgb & cov on (canvas_w, canvas_h)
    canvas_k0x = upper_res["k0x"] + ubb[0] - ox
    canvas_k0y = upper_res["k0y"] + ubb[1] - oy
    ds_c, cov_c = sample_grid_rgb_and_cov(
        upper_res["pil_img"], upper_res["mask_hw"], upper_res["ginfo"],
        canvas_k0x, canvas_k0y, canvas_w, canvas_h,
    )
    ds_raw_orig = ds_c.copy()

    # Build upper mask on canvas above seam_y and adaptively quantize (reserve 3 slots for borrowed shoes)
    seam_y = baseline - 10  # y = 111
    upper_mask_c = np.zeros((canvas_h, canvas_w), dtype=bool)
    um = upper_res["final_mask"]
    for y in range(uh):
        ty = oy + y
        if 0 <= ty < seam_y:
            for x in range(uw):
                tx = ox + x
                if 0 <= tx < canvas_w and um[ubb[1] + y, ubb[0] + x]:
                    upper_mask_c[ty, tx] = True

    # Quantize upper body with adaptive palette (preserves cry's unique amber/rose eyes, tears, mouth pinks!)
    sp_upper, ref_c, frame_pal, extra_swatches = quantize_bundle_adaptive(
        ds_c, upper_mask_c, max_colors=45,
        err_thresh=PALETTE_ERR_THRESH, merge_thresh=PALETTE_MERGE_THRESH,
    )

    sp_out = sp_upper.copy()
    opx = sp_out.load()
    rpx = ref_c.load()
    fpx = full_sp.load()
    frpx = full_ref.load()

    # Graft shoes (y >= seam_y) onto BOTH sprite and ref, snapping borrowed shoes into NEON_CAT_PALETTE + frame_pal
    borrowed = np.zeros((canvas_h, canvas_w), dtype=bool)
    for y in range(seam_y, canvas_h):
        for x in range(canvas_w):
            opx[x, y] = fpx[x, y]
            if fpx[x, y][3] == 255:
                rpx[x, y] = frpx[x, y]
                borrowed[y, x] = True

    # Bridge any leg/sock seam gap (up to 10px above seam_y, e.g. zoomed 11.8s left leg) using 12.2s
    for y in range(seam_y - 10, seam_y):
        for x in range(canvas_w):
            if opx[x, y][3] == 0 and fpx[x, y][3] == 255:
                if 20 <= x <= 68 and (
                    opx[x, seam_y][3] == 255
                    or any(opx[x, min(canvas_h - 1, yy)][3] == 255 for yy in range(seam_y, min(canvas_h, seam_y + 4)))
                ):
                    opx[x, y] = fpx[x, y]
                    rpx[x, y] = frpx[x, y]
                    borrowed[y, x] = True

    sp_out = restore_a3.clean_orphans_and_keep_main(sp_out)
    # Guarantee <= 48 colors even if 12.2s shoes brought an extra swatch
    used_cols = {sp_out.getpixel((x, y))[:3] for y in range(canvas_h) for x in range(canvas_w) if sp_out.getpixel((x, y))[3] == 255}
    if len(used_cols) > 48:
        # Snap borrowed shoes strictly to frame_pal
        shoe_pal = list(frame_pal)
        for y in range(seam_y - 10, canvas_h):
            for x in range(canvas_w):
                if borrowed[y, x] and opx[x, y][3] == 255:
                    c = opx[x, y][:3]
                    best_c = min(shoe_pal, key=lambda p: restore.rgb_dist2(c, p))
                    opx[x, y] = (*best_c, 255)
                    rpx[x, y] = (*best_c, 255)

    mask_c = np.array([[sp_out.getpixel((x, y))[3] >= 128 for x in range(canvas_w)] for y in range(canvas_h)], dtype=bool)
    body_c = np.zeros((canvas_h, canvas_w), dtype=bool)
    gh, gw = upper_res["sam_body"].shape
    sx_s = ox - ubb[0]
    sy_s = oy - ubb[1]
    for y in range(gh):
        ny = y + sy_s
        if 0 <= ny < seam_y:
            for x in range(gw):
                nx = x + sx_s
                if 0 <= nx < canvas_w:
                    body_c[ny, nx] = upper_res["sam_body"][y, x]

    diff_im, red_cnt, yel_cnt = build_diff_hint_layer(
        ds_c, cov_c, mask_c, body_c, mode="dark_bg",
        ignore_bottom_y=seam_y, borrowed_mask=borrowed,
    )
    return {
        "sprite": sp_out,
        "ref": ref_c,
        "diff": diff_im,
        "ds_rgb": ds_c,
        "ds_raw_orig": ds_raw_orig,
        "cov": cov_c,
        "mask": mask_c,
        "body": body_c,
        "red": red_cnt,
        "yellow": yel_cnt,
        "baseline": baseline,
        "extra_swatches": extra_swatches,
        "frame_palette": frame_pal,
    }


def rgb_to_hex(c: RGB) -> str:
    return f"#{c[0]:02x}{c[1]:02x}{c[2]:02x}"


def save_handoff_frame(
    who: str,
    anim: str,
    n: int,
    bundle: Dict,
    ms: int,
    manifest_frames: List[Dict],
    borrowed_note: str = "",
    before_dir: Optional[Path] = None,
) -> Dict:
    """Save sprite, .ref.png, .diff.png, run check.py, and append entry to manifest_frames."""
    sp_rel = f"{who}/{anim}-{n}.png"
    ref_rel = f"edit/{who}/{anim}-{n}.ref.png"
    diff_rel = f"edit/{who}/{anim}-{n}.diff.png"

    sp_path = SOURCE_DIR / sp_rel
    ref_path = SOURCE_DIR / ref_rel
    diff_path = SOURCE_DIR / diff_rel
    sp_path.parent.mkdir(parents=True, exist_ok=True)
    ref_path.parent.mkdir(parents=True, exist_ok=True)
    diff_path.parent.mkdir(parents=True, exist_ok=True)

    bundle["sprite"].save(sp_path)
    bundle["ref"].save(ref_path)
    bundle["diff"].save(diff_path)

    chk = sprite_check.check_sprite(sp_path, max_colors=48)
    assert bundle["sprite"].size == bundle["ref"].size == bundle["diff"].size, (
        f"Size mismatch for {sp_rel}: {bundle['sprite'].size} vs {bundle['ref'].size} vs {bundle['diff'].size}"
    )

    before_colors = None
    if before_dir is not None and (before_dir / sp_rel).exists():
        bchk = sprite_check.check_sprite(before_dir / sp_rel, max_colors=48)
        before_colors = int(bchk["color_count"])

    manifest_frames.append({
        "who": who,
        "anim": anim,
        "n": n,
        "sprite": sp_rel,
        "ref": ref_rel,
        "diff": diff_rel,
        "baseline": int(chk["baseline"]),
        "ms": int(ms),
    })

    extra_sw = bundle.get("extra_swatches", [])
    extra_hex = [{"hex": rgb_to_hex(c), "rgb": list(c), "px": int(cnt)} for c, cnt in extra_sw]
    col_str = f"{before_colors}->{chk['color_count']}/48" if before_colors is not None else f"{chk['color_count']}/48"

    status = "PASS" if chk["pass"] else "FAIL"
    print(
        f"[{status}] {sp_rel:18s} size={chk['size'][0]:2d}x{chk['size'][1]:3d} "
        f"bl={chk['baseline']:3d} orphan={chk['orphan_px']} comp={len(chk['components_8'])} "
        f"col={col_str:10s} (+{len(extra_hex)} extra) | "
        f"diff: red={bundle['red']:3d} yel={bundle['yellow']:3d}  {borrowed_note}"
    )
    return {
        "id": f"{who}/{anim}-{n}",
        "who": who,
        "anim": anim,
        "n": n,
        "sprite": sp_rel,
        "ref": ref_rel,
        "diff": diff_rel,
        "check": chk,
        "before_colors": before_colors,
        "after_colors": int(chk["color_count"]),
        "extra_colors": extra_hex,
        "red": int(bundle["red"]),
        "yellow": int(bundle["yellow"]),
        "borrowed": borrowed_note,
        "ms": int(ms),
    }


def build_color_check_sheet(
    items: List[Dict],
    out_path: Path,
    before_dir: Path,
    scale: int = 16,
):
    """Build art/source/color-check.png: 16x head/eyes/mouth zoom of every frame in 3 columns:
    原帧 (未量化原生网格) | 修前 (固定调色板) | 修后 (自适应调色板 <=48色)
    Arranged in a 3-column grid of cards so all 21 frames are crisp and easy to inspect.
    """
    f_title = restore.load_font(28, bold=True)
    f_lbl = restore.load_font(16, bold=True)
    f_sub = restore.load_font(14, bold=False)

    light_bg = (240, 242, 248)
    cards = []

    for it in items:
        who = it["who"]
        sp_after: Image.Image = it["sprite"]
        ds_orig: Image.Image = it["ds_raw_orig"]
        sp_rel = it["sprite_rel"]
        before_path = before_dir / sp_rel
        sp_before = Image.open(before_path).convert("RGBA") if before_path.exists() else sp_after

        # Crop head + eyes + mouth box centered on character's upper-middle face
        w, h = sp_after.size
        bb = sp_after.getbbox()
        if who == "big":
            # Focus tightly on eyes + mouth + blush + bangs (46x36 art pixels * 16 = 736x576 -> use 42x34 * 16 = 672x544)
            cx = (bb[0] + bb[2]) // 2
            top_y = bb[1] + int((bb[3] - bb[1]) * 0.16)
            cw_art, ch_art = 42, 34
        else:
            cx = (bb[0] + bb[2]) // 2
            top_y = bb[1] + int((bb[3] - bb[1]) * 0.24)
            cw_art, ch_art = 32, 26

        x0 = max(0, min(w - cw_art, cx - cw_art // 2))
        y0 = max(0, min(h - ch_art, top_y))
        crop_box = (x0, y0, min(w, x0 + cw_art), min(h, y0 + ch_art))

        # Original unquantized head crop
        orig_c = ds_orig.crop(crop_box).convert("RGB")

        # Before sprite head crop (handle same canvas size; fallback align if height differs)
        if sp_before.size == sp_after.size:
            bef_rgba = sp_before.crop(crop_box)
        else:
            tmp_b = Image.new("RGBA", sp_after.size, (0, 0, 0, 0))
            tmp_b.paste(sp_before, (0, sp_after.height - sp_before.height), sp_before)
            bef_rgba = tmp_b.crop(crop_box)
        bg_b = Image.new("RGBA", bef_rgba.size, (*light_bg, 255))
        bg_b.paste(bef_rgba, (0, 0), bef_rgba)
        bef_c = bg_b.convert("RGB")

        # After sprite head crop
        aft_rgba = sp_after.crop(crop_box)
        bg_a = Image.new("RGBA", aft_rgba.size, (*light_bg, 255))
        bg_a.paste(aft_rgba, (0, 0), aft_rgba)
        aft_c = bg_a.convert("RGB")

        pw, ph = orig_c.width * scale, orig_c.height * scale
        p1 = orig_c.resize((pw, ph), Image.NEAREST)
        p2 = bef_c.resize((pw, ph), Image.NEAREST)
        p3 = aft_c.resize((pw, ph), Image.NEAREST)

        pad = 10
        hdr_h = 54
        sub_h = 22
        card_w = 3 * pw + 4 * pad
        card_h = hdr_h + sub_h + ph + pad
        card = Image.new("RGB", (card_w, card_h), (246, 247, 252))
        dr = ImageDraw.Draw(card)
        dr.rectangle([0, 0, card_w, hdr_h], fill=(38, 34, 58))

        bc = it.get("before_colors")
        ac = it["after_colors"]
        extra_sw = it.get("extra_swatches", [])
        title_txt = f"{it['id']}   色数: {bc}->{ac}/48 (+{len(extra_sw)} 帧专有色)"
        dr.text((pad, 6), title_txt, fill=(248, 244, 255), font=f_lbl)

        # Draw small color chips of newly preserved frame-specific colors in header row 2
        cx_chip = pad
        for (rgb_c, cnt) in extra_sw[:10]:
            dr.rectangle([cx_chip, 30, cx_chip + 16, 46], fill=rgb_c, outline=(230, 230, 240), width=1)
            cx_chip += 20
        if extra_sw:
            hex_preview = " ".join(rgb_to_hex(c) for c, _ in extra_sw[:6])
            dr.text((cx_chip + 4, 30), hex_preview, fill=(210, 206, 238), font=f_sub)

        for ci, (clbl, p_im) in enumerate([("原帧 (未量化)", p1), ("修前 (固定色板)", p2), ("修后 (自适应色板)", p3)]):
            px0 = pad + ci * (pw + pad)
            py0 = hdr_h + sub_h
            dr.text((px0 + 2, hdr_h + 3), clbl, fill=(36, 32, 54), font=f_sub)
            card.paste(p_im, (px0, py0))
            dr.rectangle([px0 - 1, py0 - 1, px0 + pw, py0 + ph], outline=(160, 155, 185), width=2)

        cards.append(card)

    # Arrange cards in 2 columns so the final image is crisp and readable
    cols = 2
    pad = 16
    max_cw = max(c.width for c in cards)
    rows_cnt = (len(cards) + cols - 1) // cols
    row_hs = [max(c.height for c in cards[r * cols:(r + 1) * cols]) for r in range(rows_cnt)]

    title_h = 62
    total_w = cols * (max_cw + pad) + pad
    total_h = title_h + sum(rh + pad for rh in row_hs) + pad
    sheet = Image.new("RGB", (total_w, total_h), (24, 22, 36))
    dr = ImageDraw.Draw(sheet)
    dr.text(
        (pad, 15),
        f"全量 21 帧颜色与双眼/口腔/泪滴核查图（头部 {scale}× 最近邻 · 原帧 | 修前 | 修后 · 色差阈值={PALETTE_ERR_THRESH:.0f}, 合并={PALETTE_MERGE_THRESH:.0f}）",
        fill=(248, 244, 255),
        font=f_title,
    )
    cy = title_h
    for r in range(rows_cnt):
        for c_idx, card in enumerate(cards[r * cols:(r + 1) * cols]):
            cx = pad + c_idx * (max_cw + pad)
            sheet.paste(card, (cx, cy))
        cy += row_hs[r] + pad

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(".tmp.png")
    sheet.save(tmp)
    tmp.replace(out_path)
    return out_path


def run_all_hybrid(
    checkpoint: str = sam_mask.DEFAULT_CKPT,
    cov_thresh: float = 0.50,
    conf_thresh: float = 0.30,
    device: str = "cuda",
    before_dir: Path = DEFAULT_BEFORE_DIR,
):
    if device == "cuda" and not torch.cuda.is_available():
        device = "cpu"

    t0 = time.perf_counter()
    model = build_sam3_image_model(checkpoint_path=checkpoint, device=device, load_from_HF=False)
    processor = Sam3Processor(model, device=device, confidence_threshold=conf_thresh)
    t_load = time.perf_counter() - t0
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "CPU"
    print(
        f"SAM3 loaded on {device} ({gpu_name}) in {t_load:.2f}s | cov>={cov_thresh:.2f} | "
        f"palette err_thresh={PALETTE_ERR_THRESH:.1f} merge_thresh={PALETTE_MERGE_THRESH:.1f}"
    )

    manifest_frames: List[Dict] = []
    report_rows: List[Dict] = []
    review_rows: List[Dict] = []
    color_check_items: List[Dict] = []

    def record_frame(who: str, anim: str, n: int, bundle: Dict, ms: int, borrowed_note: str = ""):
        rec = save_handoff_frame(who, anim, n, bundle, ms, manifest_frames, borrowed_note, before_dir=before_dir)
        report_rows.append(rec)
        color_check_items.append({
            "id": f"{who}/{anim}-{n}",
            "who": who,
            "sprite_rel": f"{who}/{anim}-{n}.png",
            "sprite": bundle["sprite"],
            "ds_raw_orig": bundle["ds_raw_orig"],
            "before_colors": rec["before_colors"],
            "after_colors": rec["after_colors"],
            "extra_swatches": bundle.get("extra_swatches", []),
        })

    # -------------------------------------------------------------------------
    # 1. BIG wave_oh (BV1241 02.6s, 02.8s) — run FIRST so we can extract canonical ahoge from 02.6s!
    # -------------------------------------------------------------------------
    wave_res = [
        process_single_sam_frame(
            processor, FRAMES_DIR / "BV1241GzGEru/002.6.png",
            grid_roi=(125, 485, 535, 1105), prompt_box=[130, 520, 505, 1100],
            mode="dark_bg", coarse=(3.8, 4.6), cov_thresh=cov_thresh, has_top_banner=True,
            extra_pocket_fracs=[(0.50, 0.85), (0.50, 0.93), (0.14, 0.72)], device=device,
        ),
        process_single_sam_frame(
            processor, FRAMES_DIR / "BV1241GzGEru/002.8.png",
            grid_roi=(125, 485, 535, 1105), prompt_box=[130, 515, 505, 1100],
            mode="dark_bg", coarse=(3.8, 4.6), cov_thresh=cov_thresh, has_top_banner=True,
            extra_pocket_fracs=[(0.50, 0.85), (0.50, 0.93), (0.14, 0.72)],
            prompt_text="anime girl", device=device,
        ),
    ]
    wave_bundles = [
        place_bundle_on_canvas(wave_res[0], 92, 130, baseline=129, dy=0),
        place_bundle_on_canvas(wave_res[1], 92, 130, baseline=129, dy=-2),
    ]
    # Extract clean canonical curved ahoge from BV1241 02.6s (wave_oh-0), quantized strictly to canonical base palette
    ahoge_patch_raw, ahoge_root = extract_ahoge_patch_from_sprite(wave_bundles[0]["sprite"])
    ahoge_patch = restore.quantize_to_palette(ahoge_patch_raw, palette=restore.NEON_CAT_PALETTE, max_colors=48)

    # -------------------------------------------------------------------------
    # 2. BIG idle (BV1241 01.4s + borrowed ahoge from 02.6s + 1px breathe frame)
    # -------------------------------------------------------------------------
    idle_res = process_single_sam_frame(
        processor, FRAMES_DIR / "BV1241GzGEru/001.4.png",
        grid_roi=(162, 500, 535, 1096), prompt_box=[165, 560, 535, 1090],
        mode="dark_bg", coarse=(3.5, 5.0), cov_thresh=cov_thresh, has_top_banner=True,
        extra_pocket_fracs=[(0.14, 0.42), (0.85, 0.42), (0.13, 0.58), (0.80, 0.74), (0.50, 0.81), (0.50, 0.87), (0.50, 0.94)],
        device=device,
    )
    idle0_b = place_bundle_on_canvas(idle_res, 87, 130, baseline=129, max_colors=46)
    idle0_b = graft_ahoge_onto_bundle(
        idle0_b, ahoge_patch, ahoge_root, mode="dark_bg",
        clear_top_smudge_x=(31, 43), root_x_override=39,
    )
    idle1_sp, idle1_ref, idle1_diff = make_breathe_pair(idle0_b["sprite"], idle0_b["ref"], idle0_b["diff"], drop_row=78)
    idle1_ds = make_breathe_pair(idle0_b["sprite"], idle0_b["ds_raw_orig"].convert("RGBA"), idle0_b["diff"], drop_row=78)[1].convert("RGB")
    idle1_b = {
        "sprite": idle1_sp, "ref": idle1_ref, "diff": idle1_diff,
        "ds_raw_orig": idle1_ds, "extra_swatches": idle0_b["extra_swatches"],
        "red": idle0_b["red"], "yellow": idle0_b["yellow"], "baseline": 129,
    }
    record_frame("big", "idle", 0, idle0_b, 650, "呆毛借自 BV1241 02.6s（01.4s被标题牌遮挡）")
    record_frame("big", "idle", 1, idle1_b, 650, "呼吸派生帧（含借用呆毛，drop_row=78）")
    idle0 = idle0_b["sprite"]
    idle1 = idle1_b["sprite"]
    # Regenerate Task A2 compare-idle.png & idle-breathe@8x.gif
    native_ref = Image.open(Path("G:/hz/codes/Logox/.superpowers/theater-refs/bv1jd/native-ref.png")).convert("RGBA")
    raw_014 = idle_res["pil_img"].crop((158, 520, 540, 1100))
    restore.build_compare_sheet(raw_014, native_ref, idle0, idle1, BIG_DIR / "compare-idle.png", scale=8)
    restore.build_breathe_gif(idle0, idle1, BIG_DIR / "idle-breathe@8x.gif", scale=8, frame_ms=650)

    # Keep sulk untouched as reference row in review-a3.png
    sulk_placed = [Image.open(BIG_DIR / f"sulk-{i}.png").convert("RGBA") for i in range(2)]
    review_rows.append({
        "who": "big", "anim": "idle", "baseline": 129,
        "title": "big / idle（B1 待机 · SAM3混合+自适应色板 · BV1241 01.4s + 02.6s借呆毛 · 87×130 baseline=129）",
        "frames": [("idle-0", idle0), ("idle-1", idle1)],
    })
    review_rows.append({
        "who": "big", "anim": "sulk", "baseline": 125,
        "title": "big / sulk（B6 小性子背对 · 已改标 A4 补画，保留旧还原作参考底图 · 87×126）",
        "frames": [(f"sulk-{i}", sp) for i, sp in enumerate(sulk_placed)],
    })

    # Save wave_oh handoff & GIF
    for i, b in enumerate(wave_bundles):
        record_frame("big", "wave_oh", i, b, 200)
    restore_a3.build_anim_gif([b["sprite"] for b in wave_bundles], ANIM_DIR / "big-wave_oh@8x.gif", scale=8, frame_ms=200)
    review_rows.append({
        "who": "big", "anim": "wave_oh", "baseline": 129,
        "title": "big / wave_oh（B7 惊呼招手 · SAM3混合+自适应色板 · BV1241 02.6s, 02.8s · 92×130 baseline=129）",
        "frames": [(f"wave_oh-{i}", b["sprite"]) for i, b in enumerate(wave_bundles)],
    })

    # -------------------------------------------------------------------------
    # 3. BIG cheer (BV1241 03.2s, 08.0s, 06.8s + pre-quantization confetti cleanup & borrowed ahoge on 06.8s)
    # -------------------------------------------------------------------------
    cheer_specs = [
        ("003.2", (150, 485, 535, 1095), [150, 525, 505, 1090], (3.9, 4.6), [(0.50, 0.85), (0.50, 0.93), (0.85, 0.44)]),
        ("008.0", (150, 485, 535, 1095), [150, 515, 510, 1090], (3.8, 4.5), [(0.50, 0.85), (0.50, 0.93), (0.16, 0.54), (0.84, 0.48)]),
        ("006.8", (140, 520, 535, 1155), [145, 575, 525, 1145], (4.0, 4.8), [(0.48, 0.85), (0.16, 0.52), (0.24, 0.68)]),
    ]
    cheer_bundles = []
    for idx, (ts, groi, pbox, coarse, pfracs) in enumerate(cheer_specs):
        res = process_single_sam_frame(
            processor, FRAMES_DIR / f"BV1241GzGEru/{ts}.png",
            grid_roi=groi, prompt_box=pbox, mode="dark_bg", coarse=coarse,
            cov_thresh=cov_thresh, has_top_banner=True, extra_pocket_fracs=pfracs, device=device,
        )
        b = place_bundle_on_canvas(
            res, 92, 130, baseline=129,
            max_colors=45 if idx == 2 else 48,
            pre_clean_cheer2=(idx == 2),
        )
        if idx == 2:
            b = graft_ahoge_onto_bundle(b, ahoge_patch, ahoge_root, mode="dark_bg", clear_top_smudge_x=(28, 54), root_x_override=42)
        cheer_bundles.append(b)
    for i, b in enumerate(cheer_bundles):
        note = "呆毛借自 BV1241 02.6s（06.8s被白牌遮挡）+ 彩纸预清理" if i == 2 else ""
        record_frame("big", "cheer", i, b, 220, note)
    restore_a3.build_anim_gif(
        [cheer_bundles[0]["sprite"], cheer_bundles[1]["sprite"], cheer_bundles[0]["sprite"], cheer_bundles[1]["sprite"], cheer_bundles[2]["sprite"], cheer_bundles[2]["sprite"]],
        ANIM_DIR / "big-cheer@8x.gif", scale=8, frame_ms=220,
    )
    review_rows.append({
        "who": "big", "anim": "cheer", "baseline": 129,
        "title": "big / cheer（B8 开心夸夸 · SAM3混合+自适应色板 · 03.2s, 08.0s + 06.8s · 92×130 baseline=129）",
        "frames": [(f"cheer-{i}", b["sprite"]) for i, b in enumerate(cheer_bundles)],
    })

    # -------------------------------------------------------------------------
    # 4. BIG shocked (BV1jd 28.6s, 29.0s — full right hair curl + pink inner ears!)
    # -------------------------------------------------------------------------
    shck_bundles = []
    shelf_yellows = [(246, 216, 122), (198, 158, 76), (152, 86, 28), (232, 158, 44), (255, 218, 96)]
    for idx, ts in enumerate(["028.6", "029.0"]):
        res = process_single_sam_frame(
            processor, FRAMES_DIR / f"BV1jdyyzUEsb/{ts}.png",
            grid_roi=(96, 170, 484, 705), prompt_box=[108, 170, 476, 702],
            mode="bright_bg", coarse=(3.85, 4.15), fixed_scale=4.0,
            cov_thresh=cov_thresh, extra_pocket_fracs=[(0.52, 0.84), (0.52, 0.93)], device=device,
        )
        b = place_bundle_on_canvas(res, 92, 126, baseline=125, dx=idx)
        # Strip any residual warm yellow wooden shelf corner strictly outside the right hair curl (x>=78)
        sp_clean = b["sprite"].copy()
        spx = sp_clean.load()
        dpx = b["ds_rgb"].load()
        for y in range(56, 88):
            for x in range(78, sp_clean.width):
                if spx[x, y][3] == 255 and (spx[x, y][:3] in shelf_yellows or is_warm_wood_shelf(dpx[x, y], allow_gold_trim=False)):
                    spx[x, y] = (0, 0, 0, 0)
        sp_clean = restore_a3.clean_orphans_and_keep_main(sp_clean)
        w, h = sp_clean.size
        mask_new = np.array([[sp_clean.getpixel((x, y))[3] >= 128 for x in range(w)] for y in range(h)], dtype=bool)
        diff_im, red_cnt, yel_cnt = build_diff_hint_layer(
            b["ds_rgb"], b["cov"], mask_new, b["body"], mode="bright_bg"
        )
        b["sprite"] = sp_clean
        b["mask"] = mask_new
        b["diff"] = diff_im
        b["red"] = red_cnt
        b["yellow"] = yel_cnt
        shck_bundles.append(b)
    for i, b in enumerate(shck_bundles):
        record_frame("big", "shocked", i, b, 120)
    restore_a3.build_anim_gif([b["sprite"] for b in shck_bundles], ANIM_DIR / "big-shocked@8x.gif", scale=8, frame_ms=120)
    review_rows.append({
        "who": "big", "anim": "shocked", "baseline": 125,
        "title": "big / shocked（B9 惊呆 · SAM3混合+自适应色板 · BV1jd 28.6s, 29.0s · 92×126 baseline=125）",
        "frames": [(f"shocked-{i}", b["sprite"]) for i, b in enumerate(shck_bundles)],
    })

    # -------------------------------------------------------------------------
    # 5. BIG cry (BV1241 11.0s, 11.4s, 11.8s + shoes y>=111 borrowed from 12.2s)
    # -------------------------------------------------------------------------
    cry_full_res = process_single_sam_frame(
        processor, FRAMES_DIR / "BV1241GzGEru/012.2.png",
        grid_roi=(150, 520, 540, 1150), prompt_box=[155, 545, 515, 1135],
        mode="dark_bg", coarse=(4.6, 5.8), cov_thresh=cov_thresh, has_top_banner=True,
        extra_pocket_fracs=[(0.50, 0.84), (0.50, 0.93)], device=device,
    )
    cry_full_b = place_bundle_on_canvas(cry_full_res, 87, 122, baseline=121)
    cry_bundles = []
    for idx, (ts, coarse) in enumerate([("011.0", (8.1, 9.1)), ("011.4", (8.5, 9.5)), ("011.8", (8.9, 9.9))]):
        u_res = process_single_sam_frame(
            processor, FRAMES_DIR / f"BV1241GzGEru/{ts}.png",
            grid_roi=(0, 220, 720, 1280), prompt_box=[10, 240, 705, 1278],
            mode="dark_bg", coarse=coarse, cov_thresh=cov_thresh,
            extra_pocket_fracs=[(0.50, 0.92)], device=device,
        )
        cb = graft_cry_bundle(u_res, cry_full_b, canvas_w=87, canvas_h=122, baseline=121, target_top_y=3)
        cry_bundles.append(cb)
    for i, b in enumerate(cry_bundles):
        record_frame("big", "cry", i, b, 220, "鞋底 y>=111 借自 BV1241 12.2s（11.x 原帧出画）")
    restore_a3.build_anim_gif([b["sprite"] for b in cry_bundles], ANIM_DIR / "big-cry@8x.gif", scale=8, frame_ms=220)
    review_rows.append({
        "who": "big", "anim": "cry", "baseline": 121,
        "title": "big / cry（B10 哭哭 · SAM3混合+自适应色板 · 11.0s/11.4s/11.8s + 12.2s借鞋底 · 87×122）",
        "frames": [(f"cry-{i}", b["sprite"]) for i, b in enumerate(cry_bundles)],
    })

    # -------------------------------------------------------------------------
    # 6. BIG dragged (BV1jd 17.5s + kicking-legs alt)
    # -------------------------------------------------------------------------
    drag_res = process_single_sam_frame(
        processor, FRAMES_DIR / "BV1jdyyzUEsb/017.5.png",
        grid_roi=(100, 180, 504, 660), prompt_box=[115, 195, 488, 650],
        mode="bright_bg", coarse=(3.85, 4.15), fixed_scale=4.0,
        cov_thresh=cov_thresh, extra_pocket_fracs=[(0.52, 0.86)],
        prompt_text="anime girl", device=device,
    )
    drag0_b = place_bundle_on_canvas(drag_res, 92, 122, baseline=118)
    drag1_sp, drag1_ref, drag1_diff = make_dragged_kick_pair(drag0_b["sprite"], drag0_b["ref"], drag0_b["diff"])
    drag1_ds = make_dragged_kick_pair(drag0_b["sprite"], drag0_b["ds_raw_orig"].convert("RGBA"), drag0_b["diff"])[1].convert("RGB")
    drag1_b = {
        "sprite": drag1_sp, "ref": drag1_ref, "diff": drag1_diff,
        "ds_raw_orig": drag1_ds, "extra_swatches": drag0_b["extra_swatches"],
        "red": drag0_b["red"], "yellow": drag0_b["yellow"], "baseline": 119,
    }
    record_frame("big", "dragged", 0, drag0_b, 140)
    record_frame("big", "dragged", 1, drag1_b, 140, "悬空蹬腿派生帧")
    restore_a3.build_anim_gif([drag0_b["sprite"], drag1_b["sprite"]], ANIM_DIR / "big-dragged@8x.gif", scale=8, frame_ms=140)
    review_rows.append({
        "who": "big", "anim": "dragged", "baseline": 118,
        "title": "big / dragged（B13 被拖拽 · SAM3混合+自适应色板 · BV1jd 17.5s + 蹬腿帧 · 92×122）",
        "frames": [("dragged-0", drag0_b["sprite"]), ("dragged-1", drag1_b["sprite"])],
    })

    # -------------------------------------------------------------------------
    # 7. MINI idle (BV1241 02.6s + 1px breathe, 48x64 baseline=62)
    # -------------------------------------------------------------------------
    m_idle_res = process_single_sam_frame(
        processor, FRAMES_DIR / "BV1241GzGEru/002.6.png",
        grid_roi=(485, 830, 710, 1125), prompt_box=[495, 845, 705, 1118],
        mode="dark_bg", coarse=(3.9, 4.5), cov_thresh=cov_thresh,
        extra_pocket_fracs=[(0.50, 0.92)], device=device,
    )
    m_idle0_b = place_bundle_on_canvas(m_idle_res, 48, 64, baseline=62)
    m_idle1_sp, m_idle1_ref, m_idle1_diff = make_breathe_pair(m_idle0_b["sprite"], m_idle0_b["ref"], m_idle0_b["diff"], drop_row=44)
    m_idle1_ds = make_breathe_pair(m_idle0_b["sprite"], m_idle0_b["ds_raw_orig"].convert("RGBA"), m_idle0_b["diff"], drop_row=44)[1].convert("RGB")
    m_idle1_b = {
        "sprite": m_idle1_sp, "ref": m_idle1_ref, "diff": m_idle1_diff,
        "ds_raw_orig": m_idle1_ds, "extra_swatches": m_idle0_b["extra_swatches"],
        "red": m_idle0_b["red"], "yellow": m_idle0_b["yellow"], "baseline": 62,
    }
    record_frame("mini", "idle", 0, m_idle0_b, 650)
    record_frame("mini", "idle", 1, m_idle1_b, 650, "呼吸派生帧 (drop_row=44)")
    restore_a3.build_anim_gif([m_idle0_b["sprite"], m_idle1_b["sprite"]], ANIM_DIR / "mini-idle@8x.gif", scale=8, frame_ms=650)
    review_rows.append({
        "who": "mini", "anim": "idle", "baseline": 62,
        "title": "mini / idle（小氖猫·待机 · SAM3混合+自适应色板 · BV1241 02.6s · 48×64 baseline=62）",
        "frames": [("idle-0", m_idle0_b["sprite"]), ("idle-1", m_idle1_b["sprite"])],
    })

    # -------------------------------------------------------------------------
    # 8. MINI work (BV1241 01.6s + 1px clipboard bob, 48x64 baseline=62)
    # -------------------------------------------------------------------------
    m_work_res = process_single_sam_frame(
        processor, FRAMES_DIR / "BV1241GzGEru/001.6.png",
        grid_roi=(490, 830, 715, 1125), prompt_box=[500, 845, 710, 1118],
        mode="dark_bg", coarse=(3.9, 4.6), cov_thresh=cov_thresh,
        extra_pocket_fracs=[(0.50, 0.92)], device=device,
    )
    m_work0_b = place_bundle_on_canvas(m_work_res, 48, 64, baseline=62)
    m_work1_sp, m_work1_ref, m_work1_diff = make_breathe_pair(m_work0_b["sprite"], m_work0_b["ref"], m_work0_b["diff"], drop_row=42)
    m_work1_ds = make_breathe_pair(m_work0_b["sprite"], m_work0_b["ds_raw_orig"].convert("RGBA"), m_work0_b["diff"], drop_row=42)[1].convert("RGB")
    m_work1_b = {
        "sprite": m_work1_sp, "ref": m_work1_ref, "diff": m_work1_diff,
        "ds_raw_orig": m_work1_ds, "extra_swatches": m_work0_b["extra_swatches"],
        "red": m_work0_b["red"], "yellow": m_work0_b["yellow"], "baseline": 62,
    }
    record_frame("mini", "work", 0, m_work0_b, 320)
    record_frame("mini", "work", 1, m_work1_b, 320, "呼吸派生帧 (drop_row=42)")
    restore_a3.build_anim_gif([m_work0_b["sprite"], m_work1_b["sprite"]], ANIM_DIR / "mini-work@8x.gif", scale=8, frame_ms=320)
    review_rows.append({
        "who": "mini", "anim": "work", "baseline": 62,
        "title": "mini / work（小氖猫·干活记事板 · SAM3混合+自适应色板 · BV1241 01.6s · 48×64 baseline=62）",
        "frames": [("work-0", m_work0_b["sprite"]), ("work-1", m_work1_b["sprite"])],
    })

    # -------------------------------------------------------------------------
    # 9. MINI shocked (BV1241 19.2s, 19.3s hop, 19.6s — full 15px standing-up ahoge!)
    # -------------------------------------------------------------------------
    m_shck_specs = [
        ("019.2", (195, 650, 540, 1200), [200, 660, 535, 1185], (6.1, 6.8), 0),
        ("019.3", (195, 600, 540, 1150), [200, 615, 535, 1145], (6.2, 6.9), -2),
        ("019.6", (195, 650, 550, 1200), [200, 640, 545, 1165], (6.4, 7.1), 0),
    ]
    m_shck_bundles = []
    for idx, (ts, groi, pbox, coarse, dy) in enumerate(m_shck_specs):
        res = process_single_sam_frame(
            processor, FRAMES_DIR / f"BV1241GzGEru/{ts}.png",
            grid_roi=groi, prompt_box=pbox, mode="dark_bg", coarse=coarse,
            cov_thresh=cov_thresh, device=device,
        )
        fm = res["final_mask"]
        ys_m, xs_m = np.where(fm)
        if len(ys_m) > 0:
            my1 = int(ys_m.max())
            dpx = res["ds_rgb"].load()
            mx_mid = (int(xs_m.min()) + int(xs_m.max())) // 2
            for y in range(max(0, my1 - 6), my1 + 1):
                for x in range(fm.shape[1]):
                    if fm[y, x] and abs(x - mx_mid) >= 11:
                        r, g, b = dpx[x, y]
                        luma = 0.299 * r + 0.587 * g + 0.114 * b
                        if luma <= 70 and not restore.is_cool_navy_garment((r, g, b)):
                            fm[y, x] = False
            res["final_mask"] = keep_main_component_and_strip_orphans_mask(fm)
        b = place_bundle_on_canvas(res, 48, 72, baseline=70, dy=dy)
        m_shck_bundles.append(b)
    for i, b in enumerate(m_shck_bundles):
        record_frame("mini", "shocked", i, b, 160)
    restore_a3.build_anim_gif([b["sprite"] for b in m_shck_bundles], ANIM_DIR / "mini-shocked@8x.gif", scale=8, frame_ms=160)
    review_rows.append({
        "who": "mini", "anim": "shocked", "baseline": 70,
        "title": "mini / shocked（小氖猫·震惊心虚 · SAM3混合+自适应色板 · 19.2s, 19.3s, 19.6s · 48×72）",
        "frames": [(f"shocked-{i}", b["sprite"]) for i, b in enumerate(m_shck_bundles)],
    })

    # -------------------------------------------------------------------------
    # Save manifest.json, review-a3.png, scale-check.png, color-check.png, and summary report
    # -------------------------------------------------------------------------
    manifest = {
        "frames": manifest_frames,
        "idle": {
            "big": "big/idle-0.png",
            "mini": "mini/idle-0.png",
        },
    }
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    restore_a3.build_review_sheet(review_rows, idle0, REVIEW_PATH, scale=8)
    scale_items = [
        ("idle-0 (基准)", idle0, 129),
        ("sulk-0 (参考)", sulk_placed[0], 125),
        ("wave_oh-0", wave_bundles[0]["sprite"], 129),
        ("cheer-0 (鼓掌)", cheer_bundles[0]["sprite"], 129),
        ("cheer-2 (拇指)", cheer_bundles[2]["sprite"], 129),
        ("shocked-0", shck_bundles[0]["sprite"], 125),
        ("cry-0", cry_bundles[0]["sprite"], 121),
        ("dragged-0", drag0_b["sprite"], 118),
    ]
    restore_a3.build_scale_check_sheet(scale_items, SCALE_CHECK_PATH, scale=4)
    build_color_check_sheet(color_check_items, COLOR_CHECK_PATH, before_dir=before_dir, scale=16)

    all_pass = all(r["check"]["pass"] for r in report_rows)
    summary = {
        "device": device,
        "gpu_name": gpu_name,
        "model_load_s": round(t_load, 2),
        "cov_thresh": cov_thresh,
        "palette_thresholds": {
            "metric": "redmean_euclidean_sqrt_rgb_dist2",
            "err_thresh": PALETTE_ERR_THRESH,
            "merge_thresh": PALETTE_MERGE_THRESH,
            "max_colors": 48,
        },
        "outline_thresholds": {
            "dark_bg": {
                "max_luma": OUTLINE_DARK_BG_MAX_LUMA,
                "max_channel": OUTLINE_DARK_BG_MAX_CHAN,
                "max_r_minus_b": OUTLINE_DARK_BG_MAX_R_MINUS_B,
            },
            "bright_bg": {
                "max_luma": OUTLINE_BRIGHT_BG_MAX_LUMA,
                "max_channel": OUTLINE_BRIGHT_BG_MAX_CHAN,
                "max_r_minus_b": OUTLINE_BRIGHT_BG_MAX_R_MINUS_B,
            },
        },
        "all_pass": all_pass,
        "frame_count": len(report_rows),
        "frames": report_rows,
    }
    (EDIT_DIR / "hybrid_report.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(f"\nManifest saved: {MANIFEST_PATH} ({len(manifest_frames)} frames)")
    print(f"Review sheet saved: {REVIEW_PATH}")
    print(f"Color check sheet saved: {COLOR_CHECK_PATH}")
    print(f"All 21 SAM3-hybrid sprites passed check.py: {all_pass}")
    return 0 if all_pass else 1


def main():
    parser = argparse.ArgumentParser(description="Run full-batch SAM3 hybrid restoration + editor handoff.")
    parser.add_argument("--checkpoint", type=str, default=sam_mask.DEFAULT_CKPT)
    parser.add_argument("--cov-thresh", type=float, default=0.50)
    parser.add_argument("--conf-thresh", type=float, default=0.30)
    parser.add_argument("--device", type=str, default="cuda", choices=["cuda", "cpu"])
    parser.add_argument("--before-dir", type=Path, default=DEFAULT_BEFORE_DIR)
    args = parser.parse_args()
    sys.exit(
        run_all_hybrid(
            checkpoint=args.checkpoint,
            cov_thresh=args.cov_thresh,
            conf_thresh=args.conf_thresh,
            device=args.device,
            before_dir=args.before_dir,
        )
    )


if __name__ == "__main__":
    main()
