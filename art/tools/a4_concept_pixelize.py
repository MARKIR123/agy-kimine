#!/usr/bin/env python3
"""
Task A4 Concept-First Pixelization Pipeline:
  1. Measures each generated concept image's pixel-art grid (pitch & phase) using grid.py.
  2. Performs edge-aligned grid cell downsampling (inner-core median + crisp outline preservation)
     back to native pixel resolution (~87x130 matching idle-0.png).
  3. Removes the flat white background cleanly via border flood-fill + safe inter-leg/hair-loop
     pure-white background detection (preserving white clothes, socks, sclera, and fangs).
  4. Quantizes to idle-0.png's 39-color palette (+ optional frame-specific colors if color
     distance exceeds threshold, capped at <= 48 total colors).
  5. Cleans 1px white-halo/orphan artifacts, aligns foot baseline to y=129 (idle-0 baseline),
     validates all outputs with check.py, and renders art/source/a4/review-a4-batch1b.png.
"""

import sys
from collections import deque
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
BASE_IDLE = Path("G:/hz/codes/agy-mascot/art/source/big/idle-0.png")
CONCEPT_DIR = REPO_ROOT / "art" / "source" / "a4" / "concept"
REVIEW_PATH = REPO_ROOT / "art" / "source" / "a4" / "review-a4-batch1b.png"

sys.path.insert(0, str(REPO_ROOT / "art" / "tools"))
import check as sprite_check  # noqa: E402
import grid as grid_tool  # noqa: E402


def load_idle_palette() -> np.ndarray:
    im = Image.open(BASE_IDLE).convert("RGBA")
    arr = np.array(im, dtype=np.uint8)
    opaque = arr[arr[..., 3] > 0][:, :3]
    return np.unique(opaque, axis=0)


def detect_grid_params(img: Image.Image) -> Dict:
    arr = np.array(img.convert("RGB"), dtype=np.uint8)
    nonw = np.any(arr < 245, axis=-1)
    ys, xs = np.where(nonw)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    # Expand ROI slightly by 4px for boundary peaks
    w, h = img.size
    roi = (max(0, x0 - 4), max(0, y0 - 4), min(w, x1 + 4), min(h, y1 + 4))
    gx, gy = grid_tool.edge_profiles(img, roi)
    rx = grid_tool.score_period_1d(gx, min_scale=4.0, max_scale=14.0, step=0.05)
    ry = grid_tool.score_period_1d(gy, min_scale=4.0, max_scale=14.0, step=0.05)
    return {
        "bbox": (x0, y0, x1, y1),
        "roi": roi,
        "sx": float(rx["scale"]),
        "sy": float(ry["scale"]),
        "ox": (roi[0] + float(rx["offset"])) % float(rx["scale"]),
        "oy": (roi[1] + float(ry["offset"])) % float(ry["scale"]),
        "cx": float(rx["contrast"]),
        "cy": float(ry["contrast"]),
    }


def build_edge_locked_lines(
    profile: Sequence[float],
    length: int,
    scale: float,
    offset: float,
    search_radius: float = 1.6,
) -> List[float]:
    """
    Build monotonically spaced grid boundary lines starting near `offset` with nominal
    step `scale`, gently snapping each boundary to the strongest local gradient peak
    within +-search_radius pixels to absorb subtle non-uniformity in AI-generated grids.
    """
    prof = np.asarray(profile, dtype=np.float32)
    mean_p = float(np.mean(prof)) if len(prof) > 0 else 1.0
    lines: List[float] = []
    # Start slightly before 0 or at offset
    pos = offset
    while pos - scale >= 0:
        pos -= scale

    while pos <= length:
        if 0 <= pos < len(prof):
            lo = max(0, int(round(pos - search_radius)))
            hi = min(len(prof) - 1, int(round(pos + search_radius)))
            window = prof[lo : hi + 1]
            peak_idx = lo + int(np.argmax(window))
            peak_val = float(prof[peak_idx])
            # Only snap if there is a genuine edge peak here (above global mean)
            if peak_val > mean_p * 1.15:
                # Blend gently so we track local drift without jittering on noise
                snapped = 0.75 * (peak_idx + 1.0) + 0.25 * pos
                lines.append(snapped)
                # Gently adapt next anchor so cumulative drift is absorbed cleanly
                pos = 0.65 * (snapped + scale) + 0.35 * (pos + scale)
                continue
        lines.append(pos)
        pos += scale
    return lines


def downsample_on_grid(img: Image.Image, ginfo: Dict) -> np.ndarray:
    """
    Downsample RGB image onto detected (edge-locked) art-pixel grid using inner-core
    robust median sampling to eliminate JPEG compression & boundary blur.
    """
    rgb = np.array(img.convert("RGB"), dtype=np.uint8)
    h, w = rgb.shape[:2]
    gx, gy = grid_tool.edge_profiles(img, (0, 0, w, h))

    xs = build_edge_locked_lines(gx, w, ginfo["sx"], ginfo["ox"], search_radius=1.6)
    ys = build_edge_locked_lines(gy, h, ginfo["sy"], ginfo["oy"], search_radius=1.6)

    # Keep only valid positive-width cells inside image
    x_edges = [max(0, min(w, int(round(v)))) for v in xs]
    y_edges = [max(0, min(h, int(round(v)))) for v in ys]
    x_cells = [(x_edges[i], x_edges[i + 1]) for i in range(len(x_edges) - 1) if x_edges[i + 1] - x_edges[i] >= 3]
    y_cells = [(y_edges[i], y_edges[i + 1]) for i in range(len(y_edges) - 1) if y_edges[i + 1] - y_edges[i] >= 3]

    out = np.zeros((len(y_cells), len(x_cells), 3), dtype=np.uint8)
    for iy, (ya, yb) in enumerate(y_cells):
        ch = yb - ya
        # Inner core [25%..75%] avoids boundary ringing
        cy0 = ya + max(1, ch // 4)
        cy1 = max(cy0 + 1, yb - max(1, ch // 4))
        for ix, (xa, xb) in enumerate(x_cells):
            cw = xb - xa
            cx0 = xa + max(1, cw // 4)
            cx1 = max(cx0 + 1, xb - max(1, cw // 4))
            patch = rgb[cy0:cy1, cx0:cx1].reshape(-1, 3)
            # Median RGB is rock-solid against JPEG mosquitoes
            out[iy, ix] = np.median(patch, axis=0).astype(np.uint8)
    return out


def remove_white_background(native_rgb: np.ndarray) -> np.ndarray:
    """
    Remove pure/near-white background via:
      1) Border-seeded 4-connected flood-fill of near-white pixels.
      2) Secondary check for fully enclosed pure-white background gaps (e.g. between
         legs/shoes or inside wavy hair loops) distinguished from white clothing/eyes
         by pure-white brightness (min channel >= 249, neutral RGB) + surrounded by
         dark outline / non-skin neighbors.
    """
    h, w = native_rgb.shape[:2]
    r = native_rgb[..., 0].astype(np.int16)
    g = native_rgb[..., 1].astype(np.int16)
    b = native_rgb[..., 2].astype(np.int16)
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    chroma = maxc - minc

    # Background candidate: bright neutral white (handles mild JPEG drift near edges)
    is_bg_cand = (minc >= 235) & (chroma <= 16)

    # 1px doorway barrier: prevent border flood-fill from leaking into white socks/sleeves/ruffles
    # through a 1px-wide bright star/ribbon gap in the dark outline!
    fg_raw = ~is_bg_cand
    pad_fg = np.pad(fg_raw, 1, mode="constant", constant_values=False)
    pinch_v = pad_fg[:-2, 1:-1] & pad_fg[2:, 1:-1]   # foreground directly above AND below
    pinch_h = pad_fg[1:-1, :-2] & pad_fg[1:-1, 2:]   # foreground directly left AND right
    # Also block 1px diagonal-pinch doorways (2px-thin bright collar/sock highlight bridged diagonally)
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

    # Strip 1px near-white JPEG fringe directly touching background (excluding white clothing interior)
    pad_bg = np.pad(bg, 1, mode="constant", constant_values=True)
    touches_bg = pad_bg[:-2, 1:-1] | pad_bg[2:, 1:-1] | pad_bg[1:-1, :-2] | pad_bg[1:-1, 2:]
    fringe = (~bg) & touches_bg & (~pinch_v) & (~pinch_h) & (minc >= 228) & (chroma <= 16)
    bg |= fringe

    # Detect enclosed pure-white background holes (between hair curls & body, or between ankles/legs)
    # Note: character's own white (#fdfaff) has slight warm/lavender tint (g < 252), while flat #FFFFFF
    # background holes in the generated image sit at pure (253..255, 253..255, 253..255) AND sit
    # strictly outside the face/eye region and are bordered almost entirely by dark outline pixels!
    pure_white = (~bg) & (r >= 251) & (g >= 251) & (b >= 251) & (chroma <= 3)
    # Find 4-connected pure_white components
    vis = np.zeros((h, w), dtype=bool)
    # Locate sprite vertical span to safely protect face/eye/fang zone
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
            # Only punch enclosed pure-white background holes in outer hair loops
            # (rel_x < 0.28 or rel_x > 0.72), NEVER inside socks, sleeves, skirt, face, or eyes!
            cxs = [p[0] for p in comp]
            cys = [p[1] for p in comp]
            rel_y = (np.mean(cys) - fy0) / fh
            rel_x = (np.mean(cxs) - fx0) / fw
            in_outer_hair_or_tail = (rel_x < 0.26 or rel_x > 0.74) and (0.28 <= rel_y <= 0.90)
            if not in_outer_hair_or_tail:
                continue
            # Count border neighbors that are dark outline vs bright clothing
            comp_set = set(comp)
            border_total = 0
            border_dark = 0
            for px, py in comp:
                for nx, ny in ((px - 1, py), (px + 1, py), (px, py - 1), (px, py + 1)):
                    if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in comp_set:
                        border_total += 1
                        if dark_outline[ny, nx] or bg[ny, nx]:
                            border_dark += 1
            # A trapped hair-loop background hole is enclosed primarily by dark hair outlines
            dark_ratio = border_dark / max(1, border_total)
            if dark_ratio >= 0.65 and len(comp) >= 2:
                for px, py in comp:
                    bg[py, px] = True

    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[..., :3] = native_rgb
    rgba[~bg, 3] = 255
    return rgba


def quantize_to_idle_palette(
    rgba: np.ndarray,
    idle_pal: np.ndarray,
    new_color_thresh: float = 34.0,
    max_colors: int = 48,
) -> Tuple[np.ndarray, List[Tuple[int, int, int]]]:
    """
    Quantize opaque pixels to idle-0's 39-color palette.
    Pixels whose Euclidean RGB distance to idle-0 exceeds `new_color_thresh`
    (e.g., vibrant open-mouth coral/red or distinct blush) are clustered and kept
    as frame-specific colors up to `max_colors` total.
    """
    out = rgba.copy()
    mask = out[..., 3] > 0
    pix = out[mask, :3].astype(np.float32)
    if len(pix) == 0:
        return out, []

    pal_f = idle_pal.astype(np.float32)
    # Compute distance of every opaque pixel to idle palette
    # (N, 1, 3) - (1, P, 3)
    dists_sq = np.sum((pix[:, None, :] - pal_f[None, :, :]) ** 2, axis=2)
    nearest_idx = np.argmin(dists_sq, axis=1)
    min_dist = np.sqrt(dists_sq[np.arange(len(pix)), nearest_idx])

    # Check outliers that genuinely need frame-specific colors
    extra_colors: List[np.ndarray] = []
    outlier_mask = min_dist > new_color_thresh
    max_extra = max(0, max_colors - len(idle_pal))
    if np.any(outlier_mask) and max_extra > 0:
        outliers = pix[outlier_mask]
        # Greedy medoid clustering of outliers with merge radius 22
        rem = outliers.copy()
        while len(rem) >= 3 and len(extra_colors) < max_extra:
            # Pick most populated cluster center via rounding to 16-step bins
            bins = (rem // 16).astype(np.int32)
            ubins, counts = np.unique(bins, axis=0, return_counts=True)
            best_bin = ubins[int(np.argmax(counts))]
            in_bin = np.all(bins == best_bin, axis=1)
            center = np.median(rem[in_bin], axis=0)
            d_c = np.sqrt(np.sum((rem - center[None, :]) ** 2, axis=1))
            cluster = rem[d_c <= 24.0]
            if len(cluster) < 3:
                break
            final_c = np.round(np.median(cluster, axis=0)).astype(np.uint8)
            extra_colors.append(final_c)
            rem = rem[d_c > 24.0]

    full_pal = (
        np.vstack([idle_pal, np.array(extra_colors, dtype=np.uint8)])
        if extra_colors
        else idle_pal
    )
    full_f = full_pal.astype(np.float32)
    d2 = np.sum((pix[:, None, :] - full_f[None, :, :]) ** 2, axis=2)
    best_idx = np.argmin(d2, axis=1)
    mapped = full_pal[best_idx]
    out[mask, :3] = mapped

    # Determine which extra colors actually got used
    used_set = set(map(tuple, mapped.tolist()))
    idle_set = set(map(tuple, idle_pal.tolist()))
    used_new = sorted(used_set - idle_set)
    return out, used_new


def clean_orphans_and_align(rgba: np.ndarray, target_h: int = 130, baseline_y: int = 129, min_w: int = 87) -> np.ndarray:
    """
    1. Keep largest 8-connected component (removes any stray floating speck outside sprite).
    2. Remove any remaining 4-connected orphan pixels (0 4-neighbors -> alpha=0).
    3. Crop to tight bbox and place bottom-centered on canvas of height `target_h`
       with foot baseline aligned strictly to `baseline_y` (matching idle-0.png = 129).
    """
    out = rgba.copy()
    out[out[..., 3] < 128] = 0
    out[out[..., 3] >= 128, 3] = 255
    h, w = out.shape[:2]

    # Keep only the main 8-connected character component
    alpha = out[..., 3] > 0
    vis = np.zeros((h, w), dtype=bool)
    comps = []
    for y in range(h):
        for x in range(w):
            if alpha[y, x] and not vis[y, x]:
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
                            if 0 <= nx < w and 0 <= ny < h and alpha[ny, nx] and not vis[ny, nx]:
                                vis[ny, nx] = True
                                q.append((nx, ny))
                comps.append(comp)
    if len(comps) > 1:
        comps.sort(key=len, reverse=True)
        for small in comps[1:]:
            for sx, sy in small:
                out[sy, sx] = (0, 0, 0, 0)

    # Iteratively prune 4-connected orphans (or connect thin 1px diagonal ahoge tip? No: check.py requires orphan_px=0!)
    # If an orphan pixel is diagonally connected to the ahoge tip, wait: check if pruning hurts or is tiny 1px corner.
    for _ in range(3):
        a = out[..., 3] > 0
        removed = 0
        for y in range(h):
            for x in range(w):
                if not a[y, x]:
                    continue
                n4 = 0
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if 0 <= nx < w and 0 <= ny < h and a[ny, nx]:
                        n4 += 1
                if n4 == 0:
                    out[y, x] = (0, 0, 0, 0)
                    removed += 1
        if removed == 0:
            break

    # Tight bbox -> place on baseline-aligned canvas
    ys, xs = np.where(out[..., 3] > 0)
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
        # If sprite is slightly taller than 130, expand top cleanly
        canvas_h = ch + 1
        canvas = np.zeros((canvas_h, canvas_w, 4), dtype=np.uint8)
        oy = 1
    canvas[oy : oy + ch, ox : ox + cw] = crop
    return canvas


def build_review_sheet(
    records: Dict[str, List[Tuple[int, Path, Path]]],
    out_path: Path,
) -> None:
    """
    Build art/source/a4/review-a4-batch1b.png on clean light background:
      1 row per action (pet_enjoy, hiss):
      Col 0: idle-0 (4x) | Cols 1-4: gen-1..4 concept originals (scaled to same height) | Cols 5-8: px-1..4 (4x)
    """
    idle0 = Image.open(BASE_IDLE).convert("RGBA")
    px_scale = 4
    cell_h = 134 * px_scale  # 536px uniform display height
    cell_w = 96 * px_scale   # 384px uniform display width
    pad = 14
    hdr_h = 34
    lbl_h = 22

    n_cols = 1 + 4 + 4  # idle-0 + 4 concepts + 4 pixelized
    total_w = n_cols * cell_w + (n_cols + 1) * pad
    total_h = hdr_h + 2 * (cell_h + lbl_h + pad) + pad

    bg_outer = (232, 236, 244, 255)
    bg_cell = (248, 250, 253, 255)
    border_col = (196, 204, 218, 255)
    txt_col = (30, 34, 48, 255)

    canvas = Image.new("RGBA", (total_w, total_h), bg_outer)
    draw = ImageDraw.Draw(canvas)
    draw.text(
        (pad, 10),
        "A4 Batch 1B (Concept-First via Gemini Image Gen)  |  Col 1: idle-0 Ref (4x)  |  Cols 2-5: Raw Concept Gen (same height)  |  Cols 6-9: Pixelized Sprite (4x)",
        fill=txt_col,
    )

    y = hdr_h
    for anim in ("pet_enjoy", "hiss"):
        items = records[anim]
        cols_spec = [("ref: idle-0 (4x)", idle0, "nearest")]
        for k, gen_p, _ in items:
            cols_spec.append((f"{anim} gen-{k} (concept)", Image.open(gen_p).convert("RGBA"), "fit"))
        for k, _, px_p in items:
            cols_spec.append((f"{anim} px-{k} (4x)", Image.open(px_p).convert("RGBA"), "nearest"))

        for ci, (lbl, im, mode) in enumerate(cols_spec):
            bx = pad + ci * (cell_w + pad)
            draw.text((bx + 4, y + 2), lbl, fill=txt_col)
            cy = y + lbl_h
            draw.rectangle([bx, cy, bx + cell_w - 1, cy + cell_h - 1], fill=bg_cell, outline=border_col)
            if mode == "nearest":
                up = im.resize((im.width * px_scale, im.height * px_scale), Image.NEAREST)
                ox = bx + (cell_w - up.width) // 2
                oy = cy + cell_h - up.height - 6
                canvas.alpha_composite(up, (ox, oy))
            else:
                # Tight-crop raw concept white border (keeping small 16px margin) so character height matches 4x sprites!
                arr_c = np.array(im.convert("RGB"))
                nonw = np.any(arr_c < 245, axis=-1)
                ys_c, xs_c = np.where(nonw)
                if len(ys_c) > 0:
                    cx0 = max(0, int(xs_c.min()) - 12)
                    cy0 = max(0, int(ys_c.min()) - 12)
                    cx1 = min(im.width, int(xs_c.max()) + 13)
                    cy1 = min(im.height, int(ys_c.max()) + 13)
                    im = im.crop((cx0, cy0, cx1, cy1))
                sc = min((cell_w - 16) / im.width, (130 * px_scale) / im.height)
                nw, nh = int(round(im.width * sc)), int(round(im.height * sc))
                up = im.resize((nw, nh), Image.BILINEAR)
                ox = bx + (cell_w - nw) // 2
                oy = cy + cell_h - nh - 6
                canvas.alpha_composite(up, (ox, oy))

        y += cell_h + lbl_h + pad

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)


def main() -> int:
    idle_pal = load_idle_palette()
    print(f"Loaded idle-0 base palette: {len(idle_pal)} colors")

    records: Dict[str, List[Tuple[int, Path, Path]]] = {"pet_enjoy": [], "hiss": []}
    all_px: List[Tuple[str, Path, Dict, List[Tuple[int, int, int]]]] = []

    for anim in ("pet_enjoy", "hiss"):
        for k in range(1, 5):
            gen_p = CONCEPT_DIR / anim / f"gen-{k}.png"
            px_p = CONCEPT_DIR / anim / f"px-{k}.png"
            im = Image.open(gen_p).convert("RGB")

            ginfo = detect_grid_params(im)
            native_rgb = downsample_on_grid(im, ginfo)
            rgba = remove_white_background(native_rgb)
            quant, new_cols = quantize_to_idle_palette(rgba, idle_pal, new_color_thresh=42.0, max_colors=48)
            final = clean_orphans_and_align(quant, target_h=130, baseline_y=129, min_w=87)

            px_p.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(final, "RGBA").save(px_p)
            records[anim].append((k, gen_p, px_p))
            all_px.append((f"{anim}/px-{k}", px_p, ginfo, new_cols))

    build_review_sheet(records, REVIEW_PATH)

    print("\n=== A4 Batch 1B Pixelization & check.py Summary ===")
    for label, px_p, ginfo, new_cols in all_px:
        res = sprite_check.check_sprite(px_p, max_colors=48)
        status = "PASS" if res["pass"] else "FAIL"
        w, h = res["size"]
        bw, bh = res["bbox_size"]
        nc_str = ", ".join(f"#{r:02x}{g:02x}{b:02x}" for r, g, b in new_cols) if new_cols else "none"
        print(
            f"{status:4s} {label:16s} grid=({ginfo['sx']:.2f}x{ginfo['sy']:.2f}, c={ginfo['cx']:.2f}/{ginfo['cy']:.2f}) "
            f"out={w:2d}x{h:3d} bbox={bw:2d}x{bh:3d} bl={res['baseline']:3d} "
            f"col={res['color_count']:2d}/48 semi={res['non_binary_alpha_px']} orph={res['orphan_px']} "
            f"new_colors=[{nc_str}]"
        )
    print(f"\nReview sheet saved: {REVIEW_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
