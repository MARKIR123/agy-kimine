#!/usr/bin/env python3
"""
Restore big/sulk back-view sprite from BV1jdyyzUEsb (005.8s–007.0s) using the
SAM3 hybrid pipeline (sam_hybrid.py: box prompt + >=0.50 cell coverage + 1px
outline dilation reclaim + adaptive palette), clean enclosed shelf/floor
pockets, apply outline-aware pixel-art rescaling to match idle-0's 87x130
scale (baseline=129), derive the STYLE.md 1px breathe frame, validate with
check.py, and render art/source/a4/sulk/review-sulk.png (8x, light & dark bg).

Usage (run inside the `sam3` conda environment):
    X:/ProgramData/Anaconda3/envs/sam3/python.exe art/tools/restore_sulk_sam.py
"""

import argparse
import json
import sys
from collections import deque
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import torch
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check as sprite_check  # noqa: E402
import restore  # noqa: E402
import sam_hybrid  # noqa: E402
import sam_mask  # noqa: E402
from sam3.model.sam3_image_processor import Sam3Processor  # noqa: E402
from sam3.model_builder import build_sam3_image_model  # noqa: E402

READONLY_IDLE0 = Path("G:/hz/codes/agy-mascot/art/source/big/idle-0.png")
FRAMES_DIR = REPO_ROOT / "art" / "source" / "frames" / "BV1jdyyzUEsb"
SULK_OUT_DIR = REPO_ROOT / "art" / "source" / "a4" / "sulk"

# Canonical back-view frame in BV1jdyyzUEsb (standing still, both feet level, cleanest shelf separation)
DEFAULT_FRAME_TS = "006.6"
DEFAULT_GRID_ROI = (260, 180, 620, 710)
DEFAULT_PROMPT_BOX = [280, 240, 585, 706]

INK = (27, 20, 46)
OUTLINE_COLORS = {(27, 20, 46), (41, 35, 78), (52, 35, 78)}


def load_idle0_palette() -> List[Tuple[int, int, int]]:
    im = Image.open(READONLY_IDLE0).convert("RGBA")
    arr = np.array(im, dtype=np.uint8)
    cols = np.unique(arr[arr[..., 3] > 0][:, :3], axis=0)
    return [tuple(int(v) for v in c) for c in cols.tolist()]


def is_shelf_or_floor_bg(rgb: Tuple[int, int, int], x: int, y: int, w: int, h: int) -> bool:
    """
    Detect residual warm wood shelf / beige wall / reddish-tan floor pixels trapped
    in pockets around the back-view hair curls, ears, ahoge, and leg gap in BV1jdyyzUEsb.
    Strictly preserves gold skirt trim (saturated yellow inside torso/skirt) and skin/socks.
    """
    r, g, b = int(rgb[0]), int(rgb[1]), int(rgb[2])
    # Warm beige/tan wood shelf (#f5d0a1, #ebba8a, #f0c696, #cba88c, #f6d09f, #ebb98a)
    is_wood_beige = (r >= 175) and (g >= 130) and (r - b >= 32) and (g - b >= 12) and (r - g <= 65)
    # Brown wood shelf frame / dark book spine (#8f5846, #563022, #ac744f, #4f2f45, #a06640, #5d2f26)
    is_wood_brown = (r > b + 14) and (r <= 190) and (g <= 150) and (b <= 125)
    # Muted dusty grey-mauve shelf shadow (#ccb3bf, #b99fac, #9e8eb0, #ab797b, #d0beb6) ONLY in outer hair/ear/leg notches
    is_dusty_shelf = (145 <= r <= 215) and (130 <= g <= 195) and (135 <= b <= 200) and (abs(r - b) <= 24) and (r - g >= 6)

    # Protect gold trim along skirt/sleeve band (x in 16..52, y in 64..82, saturated gold)
    in_gold_zone = (int(w * 0.18) <= x <= int(w * 0.80)) and (int(h * 0.62) <= y <= int(h * 0.80))
    if in_gold_zone and r >= 205 and g >= 165 and b <= 135:
        return False

    # Protect peach knee/thigh skin inside leg area (only punch center leg gap x in 45%..55%)
    in_legs_y = y >= int(h * 0.80)
    in_leg_gap_x = int(w * 0.45) <= x <= int(w * 0.55)
    if in_legs_y:
        if in_leg_gap_x and (is_wood_beige or is_wood_brown or is_dusty_shelf or (r >= 190 and g >= 120 and b <= 165)):
            return True
        return False

    # Outer notches & enclosed hair-curl loops (outside main hair/bow core)
    in_outer_hair_or_top = (
        y <= int(h * 0.22)                      # around ahoge / ears / outer ear rim
        or x <= int(w * 0.24)                   # left outer hair curl & under left bun
        or x >= int(w * 0.76)                   # right outer hair curl & under right bun
    )
    if in_outer_hair_or_top and (is_wood_beige or is_wood_brown or is_dusty_shelf):
        return True
    # Right sleeve-to-tail notch (x in 74%..92%, y in 64%..79%)
    if (int(w * 0.74) <= x <= int(w * 0.92)) and (int(h * 0.64) <= y <= int(h * 0.79)):
        if is_wood_beige or is_wood_brown or is_dusty_shelf:
            return True
    return False


def clean_native_sulk_mask(ds_rgb: Image.Image, fg_mask: np.ndarray) -> Tuple[np.ndarray, Dict[str, int]]:
    """
    Surgically strip residual enclosed shelf/floor background pixels from the SAM3
    native 66x103 back-view mask while preserving 100% of character pixels (ahoge,
    ears, buns, hair, bow, skirt, socks, shoes, and connected tail).
    """
    ys, xs = np.where(fg_mask)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    bw, bh = x1 - x0, y1 - y0
    px = ds_rgb.load()
    mask = fg_mask.copy()
    stats = {"shelf_bg_removed": 0, "leg_gap_removed": 0, "outer_notch_removed": 0}

    # 1. Remove shelf/floor colored pixels in known outer/pocket regions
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

    # 2. Clean 1-2px residual maroon/brown book pixels stuck outside the left hair-bun underside
    # (relative lx in 10%..22%, ly in 28%..36%, warm dark reddish-brown)
    for y in range(y0 + int(bh * 0.27), y0 + int(bh * 0.37)):
        for x in range(x0 + int(bw * 0.08), x0 + int(bw * 0.23)):
            if not mask[y, x]:
                continue
            r, g, b = px[x, y]
            if (r - b >= 14) and (r > g + 12) and (r <= 190):
                mask[y, x] = False
                stats["outer_notch_removed"] += 1

    # 3. Clean warm brown wood-shelf bar pixel touching right of ahoge stem (ly in 7..12, lx in 52%..64%)
    for y in range(y0 + 6, y0 + 13):
        for x in range(x0 + int(bw * 0.50), x0 + int(bw * 0.68)):
            if not mask[y, x]:
                continue
            r, g, b = px[x, y]
            # Warm reddish/brownish shelf pixel (not cool purple hair or dark outline)
            if (r - b >= 15) and (r > 70):
                mask[y, x] = False
                stats["outer_notch_removed"] += 1

    # 4. Keep main 8-connected component & strip 4-connected orphans
    mask = sam_hybrid.keep_main_component_and_strip_orphans_mask(mask)
    return mask, stats


def quantize_to_idle_adaptive(
    ds_rgb: Image.Image,
    fg_mask: np.ndarray,
    idle_pal: Sequence[Tuple[int, int, int]],
    err_thresh: float = 42.0,
    max_colors: int = 48,
) -> Tuple[Image.Image, List[Tuple[Tuple[int, int, int], int]]]:
    """
    Quantize foreground pixels strictly to idle-0's 39-color palette, adding frame-specific
    colors ONLY when a pixel's Euclidean RGB distance to the nearest idle-0 color exceeds
    `err_thresh` (eliminating near-duplicate video-compression shades while preserving any
    genuinely distinct back/bow shade).
    """
    pal_arr = np.array(idle_pal, dtype=np.float32)
    rgb_arr = np.array(ds_rgb.convert("RGB"), dtype=np.uint8)
    gh, gw = fg_mask.shape
    pix = rgb_arr[fg_mask].astype(np.float32)

    dists = np.sqrt(np.sum((pix[:, None, :] - pal_arr[None, :, :]) ** 2, axis=2))
    min_dist = np.min(dists, axis=1)

    extra_list: List[np.ndarray] = []
    max_extra = max(0, max_colors - len(idle_pal))
    outliers = pix[min_dist > err_thresh]
    if len(outliers) >= 6 and max_extra > 0:
        rem = outliers.copy()
        while len(rem) >= 6 and len(extra_list) < max_extra:
            bins = (rem // 16).astype(np.int32)
            ubins, counts = np.unique(bins, axis=0, return_counts=True)
            best_bin = ubins[int(np.argmax(counts))]
            center = np.median(rem[np.all(bins == best_bin, axis=1)], axis=0)
            dc = np.sqrt(np.sum((rem - center[None, :]) ** 2, axis=1))
            cluster = rem[dc <= 24.0]
            if len(cluster) < 6:
                break
            extra_list.append(np.round(np.median(cluster, axis=0)).astype(np.uint8))
            rem = rem[dc > 24.0]

    full_pal = np.vstack([np.array(idle_pal, dtype=np.uint8), np.array(extra_list, dtype=np.uint8)]) if extra_list else np.array(idle_pal, dtype=np.uint8)
    d2 = np.sum((pix[:, None, :] - full_pal.astype(np.float32)[None, :, :]) ** 2, axis=2)
    mapped = full_pal[np.argmin(d2, axis=1)]

    out = np.zeros((gh, gw, 4), dtype=np.uint8)
    out[fg_mask, :3] = mapped
    out[fg_mask, 3] = 255
    sp_q = Image.fromarray(out)

    idle_set = set(idle_pal)
    ucols, ucnts = np.unique(mapped, axis=0, return_counts=True)
    used_extra = [
        (tuple(int(v) for v in c), int(cnt))
        for c, cnt in zip(ucols.tolist(), ucnts.tolist())
        if tuple(int(v) for v in c) not in idle_set
    ]
    used_extra.sort(key=lambda it: -it[1])
    return sp_q, used_extra


def outline_aware_pixel_rescale(
    native_rgba: Image.Image,
    target_h: int = 128,
) -> Image.Image:
    """
    Upscale a native pixel-art sprite (e.g. 66x103 -> 82x128, ~1.24x) cleanly to match
    idle-0's height without uneven doubled-outline artifacts:
      1. Separate the 1px dark outer silhouette outline from the colored interior.
      2. Expand interior fill colors outward by 1px over the outer outline rim so
         nearest-neighbor rescaling of the fill never smears/doubles the outer outline.
      3. Rescale the binary silhouette smoothly (bilinear >= 0.50) and the interior
         colors crisply (nearest-neighbor).
      4. Re-stroke a uniform 1px #1b142e outer silhouette outline around the upscaled
         shape, while preserving the thin curved ahoge cleanly at the top.
    """
    arr = np.array(native_rgba.convert("RGBA"), dtype=np.uint8)
    sh, sw = arr.shape[:2]
    scale = target_h / float(sh)
    target_w = int(round(sw * scale))

    alpha = arr[..., 3] >= 128
    # Identify outer silhouette pixels (opaque pixels with at least one transparent 4-neighbor)
    pad_a = np.pad(alpha, 1, mode="constant", constant_values=False)
    erode4 = (
        alpha
        & pad_a[:-2, 1:-1]
        & pad_a[2:, 1:-1]
        & pad_a[1:-1, :-2]
        & pad_a[1:-1, 2:]
    )
    outer_rim = alpha & (~erode4)

    # Identify dark outline pixels on the outer rim
    rgb = arr[..., :3]
    lum = (rgb[..., 0].astype(np.int16) * 3 + rgb[..., 1].astype(np.int16) * 6 + rgb[..., 2].astype(np.int16)) // 10
    is_dark_rim = outer_rim & (lum < 75)

    # Fill dark outer rim pixels with nearest non-dark interior neighbor so fill upscales cleanly
    fill_rgb = rgb.copy()
    interior_good = alpha & (~is_dark_rim)
    # Multi-pass 4/8-neighbor dilation of interior_good colors onto is_dark_rim (and 1px outside)
    known = interior_good.copy()
    for _ in range(3):
        next_rgb = fill_rgb.copy()
        next_known = known.copy()
        ys_u, xs_u = np.where(~known)
        for y, x in zip(ys_u, xs_u):
            # Prefer 4-neighbors first, then diagonal
            found = None
            for dx, dy in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (-1, 1), (1, -1), (-1, -1)):
                nx, ny = x + dx, y + dy
                if 0 <= nx < sw and 0 <= ny < sh and known[ny, nx]:
                    found = fill_rgb[ny, nx]
                    break
            if found is not None:
                next_rgb[y, x] = found
                next_known[y, x] = True
        fill_rgb = next_rgb
        known = next_known

    # Rescale silhouette smoothly via bilinear alpha mask -> binary threshold
    alpha_u8 = (alpha.astype(np.uint8) * 255)
    alpha_up = np.array(
        Image.fromarray(alpha_u8).resize((target_w, target_h), Image.BILINEAR),
        dtype=np.uint8,
    ) >= 128

    # Rescale interior fill colors via nearest-neighbor (preserves crisp pixel-art palette!)
    fill_up = np.array(
        Image.fromarray(fill_rgb).resize((target_w, target_h), Image.NEAREST),
        dtype=np.uint8,
    )

    # Re-stroke uniform 1px #1b142e outer silhouette outline
    pad_u = np.pad(alpha_up, 1, mode="constant", constant_values=False)
    erode4_u = (
        alpha_up
        & pad_u[:-2, 1:-1]
        & pad_u[2:, 1:-1]
        & pad_u[1:-1, :-2]
        & pad_u[1:-1, 2:]
    )
    new_outer_rim = alpha_up & (~erode4_u)

    # For thin ahoge curve at the very top (y < 14), keep any 1-2px bright periwinkle core
    # from being completely swallowed by the 1px outer dark stroke!
    out = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    out[alpha_up, :3] = fill_up[alpha_up]
    out[alpha_up, 3] = 255
    out[new_outer_rim, :3] = INK
    # Restore ahoge core visibility along its interior spine (y in 2..13) where alpha_up width >= 3
    for y in range(2, 14):
        xs = np.where(alpha_up[y])[0]
        if len(xs) >= 3:
            # Keep leftmost and rightmost as INK, inner pixels as lavender fill
            out[y, xs[1:-1], :3] = fill_up[y, xs[1:-1]]

    # Strip any 4-connected orphan pixels and keep main 8-connected component
    final_mask = sam_hybrid.keep_main_component_and_strip_orphans_mask(out[..., 3] > 0)
    out[~final_mask] = (0, 0, 0, 0)
    return Image.fromarray(out)


def place_on_canvas(sprite: Image.Image, canvas_w: int = 87, canvas_h: int = 130, baseline: int = 129) -> Image.Image:
    bb = sprite.getbbox()
    if bb is None:
        raise ValueError("Empty sprite")
    crop = sprite.crop(bb)
    cw, ch = crop.size
    out = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
    ox = (canvas_w - cw) // 2
    oy = baseline - ch + 1
    out.paste(crop, (ox, oy), crop)
    return out


def make_breathe_frame(sprite: Image.Image, drop_row: int = 88) -> Image.Image:
    """Apply STYLE.md 1px breathe shift (compress 1 torso row, shift head/hair/bow down 1px, feet locked)."""
    sp1 = restore.make_breathe_frame(sprite, drop_row=drop_row)
    arr = np.array(sp1, dtype=np.uint8)
    m = sam_hybrid.keep_main_component_and_strip_orphans_mask(arr[..., 3] > 0)
    arr[~m] = (0, 0, 0, 0)
    return Image.fromarray(arr, "RGBA")


def build_review_sulk_sheet(
    raw_video_crop: Image.Image,
    restore0: Image.Image,
    restore1: Image.Image,
    idle0: Image.Image,
    out_path: Path,
    meta_text: str,
    scale: int = 8,
) -> None:
    """
    Build art/source/a4/sulk/review-sulk.png at 8x nearest-neighbor, with BOTH
    light and dark background groups:
      Col 1: 原视频帧（同尺度） | Col 2: restore-0（还原） | Col 3: restore-1（呼吸） | Col 4: idle-0（同尺度对照）
    """
    cw = restore0.width * scale
    ch = restore0.height * scale
    pad = 16
    hdr_h = 44
    grp_hdr_h = 30
    col_lbl_h = 24
    cols = 4

    total_w = cols * cw + (cols + 1) * pad
    grp_h = grp_hdr_h + col_lbl_h + ch + pad
    total_h = hdr_h + 2 * grp_h + pad

    sheet = Image.new("RGBA", (total_w, total_h), (232, 236, 244, 255))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle([0, 0, total_w, hdr_h], fill=(28, 26, 44, 255))
    draw.text((pad, 8), f"Sulk Back-View SAM3 Hybrid Restoration (8x)  |  {meta_text}", fill=(246, 244, 255, 255))
    draw.text((pad, 25), "Col 1: Video Ref 006.6s (same height)   |   Col 2: restore-0 (87x130)   |   Col 3: restore-1 (breathe)   |   Col 4: idle-0 Ref (87x130)", fill=(200, 204, 224, 255))

    # Scale raw video crop to match restore-0's exact bounding box height & baseline alignment!
    bb0 = restore0.getbbox()
    bh0 = (bb0[3] - bb0[1]) * scale
    raw_w_sc = int(round(raw_video_crop.width * (bh0 / float(raw_video_crop.height))))
    raw_up = raw_video_crop.convert("RGBA").resize((raw_w_sc, bh0), Image.NEAREST)

    groups = [
        ("Light Background Group (8x)", (246, 248, 252, 255), (28, 32, 48, 255), (176, 184, 204, 255)),
        ("Dark Background Group (8x)",  (32, 30, 48, 255),   (240, 242, 252, 255), (86, 84, 114, 255)),
    ]

    for gi, (gtitle, bg_col, txt_col, bdr_col) in enumerate(groups):
        gy = hdr_h + gi * grp_h
        if gi == 1:
            draw.rectangle([0, gy, total_w, gy + grp_h + pad], fill=(22, 20, 34, 255))
        draw.text((pad, gy + 8), gtitle, fill=txt_col)
        cy = gy + grp_hdr_h + col_lbl_h

        col_specs = [
            ("Video 006.6s (same scale)", None),
            ("sulk / restore-0", restore0),
            ("sulk / restore-1 (breathe)", restore1),
            ("ref / idle-0", idle0),
        ]
        for ci, (clbl, sp) in enumerate(col_specs):
            x0 = pad + ci * (cw + pad)
            draw.text((x0 + 2, gy + grp_hdr_h + 4), clbl, fill=txt_col)
            cell = Image.new("RGBA", (cw, ch), bg_col)
            if sp is None:
                ox = (cw - raw_up.width) // 2
                oy = bb0[1] * scale
                cell.alpha_composite(raw_up, (ox, oy))
            else:
                up = sp.resize((cw, ch), Image.NEAREST)
                cell.alpha_composite(up, (0, 0))
            # Draw subtle baseline indicator at y=129*scale
            cd = ImageDraw.Draw(cell)
            by = 129 * scale + scale - 1
            cd.line([(0, by), (cw, by)], fill=(110, 190, 255, 90), width=1)
            sheet.alpha_composite(cell, (x0, cy))
            draw.rectangle([x0, cy, x0 + cw - 1, cy + ch - 1], outline=bdr_col, width=2)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def run_restore_sulk(
    frame_ts: str = DEFAULT_FRAME_TS,
    cov_thresh: float = 0.50,
    conf_thresh: float = 0.30,
    target_h: int = 128,
    drop_row: int = 88,
    device: str = "cuda",
) -> Dict:
    if device == "cuda" and not torch.cuda.is_available():
        device = "cpu"

    idle_pal = load_idle0_palette()
    idle0_im = Image.open(READONLY_IDLE0).convert("RGBA")

    model = build_sam3_image_model(checkpoint_path=sam_mask.DEFAULT_CKPT, device=device, load_from_HF=False)
    processor = Sam3Processor(model, device=device, confidence_threshold=conf_thresh)

    frame_path = FRAMES_DIR / f"{frame_ts}.png"
    res = sam_hybrid.process_single_sam_frame(
        processor,
        frame_path,
        grid_roi=DEFAULT_GRID_ROI,
        prompt_box=DEFAULT_PROMPT_BOX,
        mode="bright_bg",
        coarse=(3.85, 4.15),
        fixed_scale=4.0,
        cov_thresh=cov_thresh,
        device=device,
    )

    clean_mask, clean_stats = clean_native_sulk_mask(res["ds_rgb"], res["final_mask"])
    sp_native, extra_cols = quantize_to_idle_adaptive(
        res["ds_rgb"], clean_mask, idle_pal=idle_pal, err_thresh=42.0, max_colors=48
    )

    # Tight native crop for rescaling & matching raw video crop for Col 1 of review-sulk.png
    bb = sp_native.getbbox()
    if bb is None:
        raise RuntimeError("Empty native sulk sprite after cleaning")
    native_crop = sp_native.crop(bb)

    # Exact corresponding raw full-res video crop
    g = res["ginfo"]
    vx0 = max(0, int(round(g["ox"] + (res["k0x"] + bb[0]) * g["sx"])))
    vy0 = max(0, int(round(g["oy"] + (res["k0y"] + bb[1]) * g["sy"])))
    vx1 = min(res["pil_img"].width, int(round(g["ox"] + (res["k0x"] + bb[2]) * g["sx"])))
    vy1 = min(res["pil_img"].height, int(round(g["oy"] + (res["k0y"] + bb[3]) * g["sy"])))
    raw_video_crop = res["pil_img"].crop((vx0, vy0, vx1, vy1))

    # Outline-aware pixel-art rescale to match idle-0 height (128px on 87x130 canvas, baseline=129)
    rescaled = outline_aware_pixel_rescale(native_crop, target_h=target_h)
    restore0 = place_on_canvas(rescaled, canvas_w=87, canvas_h=130, baseline=129)
    restore1 = make_breathe_frame(restore0, drop_row=drop_row)

    SULK_OUT_DIR.mkdir(parents=True, exist_ok=True)
    p0 = SULK_OUT_DIR / "restore-0.png"
    p1 = SULK_OUT_DIR / "restore-1.png"
    prev_p = SULK_OUT_DIR / "review-sulk.png"
    restore0.save(p0)
    restore1.save(p1)

    chk0 = sprite_check.check_sprite(p0, max_colors=48)
    chk1 = sprite_check.check_sprite(p1, max_colors=48)

    meta_text = (
        f"frame=BV1jd/{frame_ts}s  box={DEFAULT_PROMPT_BOX}  score={res['meta']['score']}  "
        f"cov>={cov_thresh:.2f}  native={native_crop.width}x{native_crop.height} -> {rescaled.width}x{rescaled.height}  "
        f"col={chk0['color_count']}/48"
    )
    build_review_sulk_sheet(raw_video_crop, restore0, restore1, idle0_im, prev_p, meta_text=meta_text, scale=8)

    summary = {
        "frame": str(frame_path),
        "prompt_box": DEFAULT_PROMPT_BOX,
        "cov_thresh": cov_thresh,
        "conf_thresh": conf_thresh,
        "sam3_meta": res["meta"],
        "grid": {"sx": g["sx"], "sy": g["sy"], "ox": g["ox"], "oy": g["oy"]},
        "native_bbox": [native_crop.width, native_crop.height],
        "rescaled_bbox": [rescaled.width, rescaled.height],
        "clean_stats": clean_stats,
        "extra_colors": [
            {"hex": f"#{c[0]:02x}{c[1]:02x}{c[2]:02x}", "rgb": list(c), "count": cnt}
            for c, cnt in extra_cols
        ],
        "check_restore0": chk0,
        "check_restore1": chk1,
        "outputs": {"restore0": str(p0), "restore1": str(p1), "review": str(prev_p)},
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Restore big/sulk back-view from BV1jdyyzUEsb using SAM3 hybrid.")
    parser.add_argument("--frame-ts", default=DEFAULT_FRAME_TS)
    parser.add_argument("--cov-thresh", type=float, default=0.50)
    parser.add_argument("--conf-thresh", type=float, default=0.30)
    parser.add_argument("--target-h", type=int, default=128)
    parser.add_argument("--drop-row", type=int, default=88)
    parser.add_argument("--device", default="cuda", choices=["cuda", "cpu"])
    args = parser.parse_args()
    summary = run_restore_sulk(
        frame_ts=args.frame_ts,
        cov_thresh=args.cov_thresh,
        conf_thresh=args.conf_thresh,
        target_h=args.target_h,
        drop_row=args.drop_row,
        device=args.device,
    )
    ok = summary["check_restore0"]["pass"] and summary["check_restore1"]["pass"]
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
