#!/usr/bin/env python3
"""SAM3 mask spike experiment: test SAM3 full-res segmentation + native pixel-grid
coverage downsampling on 3 target frames vs. existing color-flood-fill sprites.

Target frames:
  1. big/idle-0     (BV1241GzGEru @ 01.4s)
  2. big/shocked-0  (BV1jdyyzUEsb @ 28.6s)
  3. mini/shocked-0 (BV1241GzGEru @ 19.2s)

Outputs (all under git-ignored art/source/; NEVER overwrites existing sprites):
  - art/source/sam/big/idle-0.png
  - art/source/sam/big/shocked-0.png
  - art/source/sam/mini/shocked-0.png
  - art/source/sam-overlay-big-idle-0.png
  - art/source/sam-overlay-big-shocked-0.png
  - art/source/sam-overlay-mini-shocked-0.png
  - art/source/sam-spike.png  (8x nearest-neighbor, light bg, 4 cols: 原帧 | 现结果 | SAM3 | 差异)

Usage (run inside the `sam3` conda environment):
    conda run -n sam3 python art/tools/sam_mask.py
    X:/ProgramData/Anaconda3/envs/sam3/python.exe art/tools/sam_mask.py --cov-thresh 0.50
"""

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import torch
from PIL import Image, ImageDraw

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import restore
import check as sprite_check

from sam3.model_builder import build_sam3_image_model
from sam3.model.sam3_image_processor import Sam3Processor


DEFAULT_CKPT = r"G:\hz\coastline_extraction\codes\semantic-segmentation\SAM-Series\sam3\weights\sam3.pt"
FRAMES_DIR = Path("art/source/frames")
SAM_OUT_DIR = Path("art/source/sam")
SPIKE_SHEET_PATH = Path("art/source/sam-spike.png")


SPIKE_SPECS: List[Dict] = [
    {
        "name": "big-idle-0",
        "who": "big",
        "anim": "idle",
        "frame": FRAMES_DIR / "BV1241GzGEru/001.4.png",
        "existing": Path("art/source/big/idle-0.png"),
        "out": SAM_OUT_DIR / "big/idle-0.png",
        "overlay": Path("art/source/sam-overlay-big-idle-0.png"),
        "grid_roi": (162, 500, 535, 1096),
        "coarse": (3.5, 5.0),
        "fixed_scale": None,
        # Target character box [x0, y0, x1, y1] in full-res pixels (excludes neighbor mini-cat & top sign)
        "prompt_box": [165, 560, 535, 1090],
        "prompt_text": None,  # box-only visual grounding preserves ears/ahoge better than text-only
        "canvas_hint": (87, 122, 121),
    },
    {
        "name": "big-shocked-0",
        "who": "big",
        "anim": "shocked",
        "frame": FRAMES_DIR / "BV1jdyyzUEsb/028.6.png",
        "existing": Path("art/source/big/shocked-0.png"),
        "out": SAM_OUT_DIR / "big/shocked-0.png",
        "overlay": Path("art/source/sam-overlay-big-shocked-0.png"),
        "grid_roi": (96, 170, 470, 705),
        "coarse": (3.85, 4.15),
        "fixed_scale": 4.0,
        "prompt_box": [108, 170, 476, 702],
        "prompt_text": None,
        "canvas_hint": (92, 124, 123),
    },
    {
        "name": "mini-shocked-0",
        "who": "mini",
        "anim": "shocked",
        "frame": FRAMES_DIR / "BV1241GzGEru/019.2.png",
        "existing": Path("art/source/mini/shocked-0.png"),
        "out": SAM_OUT_DIR / "mini/shocked-0.png",
        "overlay": Path("art/source/sam-overlay-mini-shocked-0.png"),
        "grid_roi": (215, 650, 540, 1200),
        "coarse": (6.1, 6.8),
        "fixed_scale": None,
        "prompt_box": [200, 660, 535, 1185],
        "prompt_text": None,
        "canvas_hint": (48, 64, 62),
    },
]


def box_iou_xyxy(a: Sequence[float], b: Sequence[float]) -> float:
    ix0 = max(a[0], b[0])
    iy0 = max(a[1], b[1])
    ix1 = min(a[2], b[2])
    iy1 = min(a[3], b[3])
    iw = max(0.0, ix1 - ix0)
    ih = max(0.0, iy1 - iy0)
    inter = iw * ih
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    return inter / (area_a + area_b - inter + 1e-8)


def predict_sam3_target_mask(
    processor: Sam3Processor,
    pil_img: Image.Image,
    prompt_box: Sequence[int],
    prompt_text: Optional[str] = None,
    device: str = "cuda",
) -> Tuple[np.ndarray, Dict]:
    """Run SAM3 on full-resolution pil_img and return (mask_bool_hw, meta_dict)."""
    W, H = pil_img.size
    if device == "cuda":
        torch.cuda.synchronize()
    t0 = time.perf_counter()
    state = processor.set_image(pil_img)
    if device == "cuda":
        torch.cuda.synchronize()
    t_enc = time.perf_counter() - t0

    x0, y0, x1, y1 = prompt_box
    cxcywh = [
        (x0 + x1) / 2.0 / W,
        (y0 + y1) / 2.0 / H,
        (x1 - x0) / float(W),
        (y1 - y0) / float(H),
    ]

    if device == "cuda":
        torch.cuda.synchronize()
    t1 = time.perf_counter()

    processor.reset_all_prompts(state)
    if prompt_text:
        state = processor.set_text_prompt(state=state, prompt=prompt_text)
    out = processor.add_geometric_prompt(box=cxcywh, label=True, state=state)
    if device == "cuda":
        torch.cuda.synchronize()
    t_dec = time.perf_counter() - t1

    masks = out["masks"]
    boxes = out["boxes"]
    scores = out["scores"]
    if len(scores) == 0:
        raise RuntimeError(f"SAM3 returned 0 masks for box={prompt_box}, text={prompt_text}")

    # Pick the candidate whose predicted box has highest IoU with target prompt_box
    best_idx = 0
    best_metric = -1.0
    for i in range(len(scores)):
        b_xyxy = [float(v) for v in boxes[i].detach().cpu().tolist()]
        iou = box_iou_xyxy(b_xyxy, prompt_box)
        sc = float(scores[i].detach().cpu())
        metric = iou * 0.8 + sc * 0.2
        if metric > best_metric:
            best_metric = metric
            best_idx = i

    raw_m = masks[best_idx]
    if raw_m.ndim == 3:
        raw_m = raw_m[0]
    best_mask = raw_m.detach().cpu().numpy().astype(bool)
    sel_box = [round(float(v), 1) for v in boxes[best_idx].detach().cpu().tolist()]
    sel_score = round(float(scores[best_idx].detach().cpu()), 4)

    meta = {
        "mode": f"text({prompt_text})+box" if prompt_text else "geometric_box",
        "t_encode_s": round(t_enc, 4),
        "t_decode_s": round(t_dec, 4),
        "t_total_s": round(t_enc + t_dec, 4),
        "score": sel_score,
        "box_iou": round(box_iou_xyxy(sel_box, prompt_box), 4),
        "num_candidates": int(len(scores)),
        "selected_box": sel_box,
    }
    return best_mask, meta


def save_overlay_image(
    pil_img: Image.Image,
    mask_hw: np.ndarray,
    prompt_box: Sequence[int],
    selected_box: Sequence[float],
    out_path: Path,
):
    """Save full-resolution SAM3 raw mask overlaid on the original video frame."""
    rgb = np.array(pil_img.convert("RGB"), dtype=np.float32)
    h, w = mask_hw.shape

    # Semi-transparent emerald-green tint on masked region
    overlay = rgb.copy()
    tint = np.array([30.0, 230.0, 120.0], dtype=np.float32)
    overlay[mask_hw] = rgb[mask_hw] * 0.58 + tint * 0.42

    # Crisp 2px bright magenta boundary contour around mask
    padded = np.pad(mask_hw, 1, mode="constant", constant_values=False)
    eroded = (
        padded[1:-1, 1:-1]
        & padded[:-2, 1:-1]
        & padded[2:, 1:-1]
        & padded[1:-1, :-2]
        & padded[1:-1, 2:]
    )
    edge = mask_hw & (~eroded)
    # Dilate edge by 1px for visibility on 720p/1280p frames
    ep = np.pad(edge, 1, mode="constant", constant_values=False)
    edge2 = edge | ep[:-2, 1:-1] | ep[2:, 1:-1] | ep[1:-1, :-2] | ep[1:-1, 2:]
    overlay[edge2] = np.array([255.0, 40.0, 180.0], dtype=np.float32)

    out_im = Image.fromarray(np.clip(overlay, 0, 255).astype(np.uint8))
    dr = ImageDraw.Draw(out_im)
    # Prompt box in yellow, predicted box in cyan
    dr.rectangle(list(prompt_box), outline=(255, 224, 48), width=2)
    dr.rectangle([int(round(v)) for v in selected_box], outline=(64, 224, 255), width=2)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_im.save(out_path)


def downsample_mask_and_rgb_on_grid(
    pil_img: Image.Image,
    mask_hw: np.ndarray,
    ginfo: Dict,
    cov_thresh: float = 0.50,
) -> Tuple[Image.Image, int, int, np.ndarray]:
    """Downsample full-res SAM3 mask & RGB onto measured native art-pixel grid.

    For each art-pixel cell (kx, ky), computes exact mask pixel coverage inside the cell.
    Cells with coverage >= cov_thresh become opaque (alpha=255), with RGB sampled via
    interior-center 3x3 median from the original frame and quantized to NEON_CAT_PALETTE.

    Returns (quantized_rgba, k0x, k0y, coverage_map_hw).
    """
    ys, xs = np.where(mask_hw)
    if len(xs) == 0:
        raise RuntimeError("Empty SAM3 mask")

    W, H = pil_img.size
    sx, sy = ginfo["sx"], ginfo["sy"]
    ox, oy = ginfo["ox"], ginfo["oy"]

    k0x = int(np.floor((int(xs.min()) - ox) / sx)) - 1
    k1x = int(np.floor((int(xs.max()) - ox) / sx)) + 2
    k0y = int(np.floor((int(ys.min()) - oy) / sy)) - 1
    k1y = int(np.floor((int(ys.max()) - oy) / sy)) + 2

    gw = k1x - k0x
    gh = k1y - k0y
    rgb = pil_img.convert("RGB")
    px = rgb.load()
    dx_list = (-0.14 * sx, 0.0, 0.14 * sx)
    dy_list = (-0.14 * sy, 0.0, 0.14 * sy)

    raw_rgba = Image.new("RGBA", (gw, gh), (0, 0, 0, 0))
    opx = raw_rgba.load()
    cov_map = np.zeros((gh, gw), dtype=np.float32)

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
            if vx1 <= vx0 or vy1 <= vy0:
                continue
            cov = float(mask_hw[vy0:vy1, vx0:vx1].mean())
            cov_map[iy, ix] = cov
            if cov >= cov_thresh:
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
                opx[ix, iy] = (rs[m], gs[m], bs[m], 255)

    quant = restore.quantize_to_palette(raw_rgba, palette=restore.NEON_CAT_PALETTE, max_colors=48)
    return quant, k0x, k0y, cov_map


def sample_grid_rgb(
    pil_img: Image.Image,
    ginfo: Dict,
    k0x: int,
    k0y: int,
    gw: int,
    gh: int,
) -> Image.Image:
    """Sample gw x gh native art pixels of RGB from pil_img at grid origin (k0x, k0y)."""
    rgb = pil_img.convert("RGB")
    px = rgb.load()
    W, H = rgb.size
    sx, sy = ginfo["sx"], ginfo["sy"]
    ox, oy = ginfo["ox"], ginfo["oy"]
    dx_list = (-0.14 * sx, 0.0, 0.14 * sx)
    dy_list = (-0.14 * sy, 0.0, 0.14 * sy)
    out = Image.new("RGB", (gw, gh), (0, 0, 0))
    opx = out.load()
    for iy in range(gh):
        cy = oy + (k0y + iy + 0.5) * sy
        sample_ys = [max(0, min(H - 1, int(round(cy + d)))) for d in dy_list]
        for ix in range(gw):
            cx = ox + (k0x + ix + 0.5) * sx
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
    return out


def align_sprite_to_grid(
    sprite: Image.Image,
    pil_img: Image.Image,
    ginfo: Dict,
    approx_k0x: int,
    approx_k0y: int,
    search_w: int,
    search_h: int,
) -> Tuple[int, int]:
    """Find exact grid indices (kx_origin, ky_origin) where sprite's (0, 0) sits on the video grid."""
    pad = 16
    s_k0x = approx_k0x - pad
    s_k0y = approx_k0y - pad
    ds = sample_grid_rgb(pil_img, ginfo, s_k0x, s_k0y, search_w + 2 * pad, search_h + 2 * pad)
    dw, dh = ds.size
    dpx = ds.load()
    spx = sprite.load()
    sw, sh = sprite.size

    pts = [
        (x, y, spx[x, y][0], spx[x, y][1], spx[x, y][2])
        for y in range(0, sh, 2)
        for x in range(0, sw, 2)
        if spx[x, y][3] >= 128
    ]
    min_x = min(p[0] for p in pts)
    max_x = max(p[0] for p in pts)
    min_y = min(p[1] for p in pts)
    max_y = max(p[1] for p in pts)

    best = (1e18, 0, 0)
    for dy in range(-min_y, dh - max_y, 2):
        for dx in range(-min_x, dw - max_x, 2):
            tot = 0
            for (x, y, r, g, b) in pts:
                dr, dg, db = dpx[x + dx, y + dy]
                tot += abs(r - dr) + abs(g - dg) + abs(b - db)
            if tot < best[0]:
                best = (tot, dx, dy)

    _, bdx, bdy = best
    all_pts = [
        (x, y, spx[x, y][0], spx[x, y][1], spx[x, y][2])
        for y in range(sh)
        for x in range(sw)
        if spx[x, y][3] >= 128
    ]
    best_f = (1e18, bdx, bdy)
    for dy in range(bdy - 3, bdy + 4):
        for dx in range(bdx - 3, bdx + 4):
            tot = 0
            cnt = 0
            for (x, y, r, g, b) in all_pts:
                nx, ny = x + dx, y + dy
                if 0 <= nx < dw and 0 <= ny < dh:
                    dr, dg, db = dpx[nx, ny]
                    tot += abs(r - dr) + abs(g - dg) + abs(b - db)
                    cnt += 1
            if cnt < len(all_pts) * 0.8:
                continue
            sc = tot / float(cnt)
            if sc < best_f[0]:
                best_f = (sc, dx, dy)
    return s_k0x + best_f[1], s_k0y + best_f[2]


def build_spike_comparison_sheet(rows_data: List[Dict], out_path: Path, scale: int = 8):
    """Build 8x nearest-neighbor 4-column comparison sheet on light background:
    原视频帧（同尺度） | 现在的还原结果 | SAM3 新结果 | 差异（绿=SAM3多出、红=SAM3少掉）
    """
    f_title = restore.load_font(28, bold=True)
    f_row = restore.load_font(20, bold=True)
    f_col = restore.load_font(17, bold=True)

    light_bg = (240, 242, 248)
    pad = 18
    title_h = 64
    row_hdr_h = 40
    col_hdr_h = 30

    rendered_rows = []
    max_row_w = 0

    for item in rows_data:
        uw, uh = item["union_size"]
        cw = uw * scale
        ch = uh * scale

        # Col 1: full-res original video crop matching exact union grid bounds, scaled to (cw, ch)
        raw_disp = item["raw_crop"].convert("RGB").resize((cw, ch), Image.NEAREST)

        # Col 2: existing sprite on light bg
        bg_old = Image.new("RGBA", (uw, uh), (*light_bg, 255))
        bg_old.paste(item["old_aligned"], (0, 0), item["old_aligned"])
        old_disp = bg_old.convert("RGB").resize((cw, ch), Image.NEAREST)

        # Col 3: SAM3 sprite on light bg
        bg_sam = Image.new("RGBA", (uw, uh), (*light_bg, 255))
        bg_sam.paste(item["sam_aligned"], (0, 0), item["sam_aligned"])
        sam_disp = bg_sam.convert("RGB").resize((cw, ch), Image.NEAREST)

        # Col 4: Diff on light bg (green = SAM3 added, red = SAM3 lost, dimmed matched sprite)
        diff_im = Image.new("RGB", (uw, uh), light_bg)
        dpx = diff_im.load()
        opx = item["old_aligned"].load()
        spx = item["sam_aligned"].load()
        for y in range(uh):
            for x in range(uw):
                in_old = opx[x, y][3] >= 128
                in_sam = spx[x, y][3] >= 128
                if in_sam and not in_old:
                    dpx[x, y] = (20, 195, 72)   # GREEN: SAM3 added
                elif in_old and not in_sam:
                    dpx[x, y] = (238, 42, 58)   # RED: SAM3 lost
                elif in_old and in_sam:
                    r, g, b, _ = spx[x, y]
                    # Blend matched pixel lightly toward light_bg so green/red pop clearly
                    dpx[x, y] = (
                        int(r * 0.45 + light_bg[0] * 0.55),
                        int(g * 0.45 + light_bg[1] * 0.55),
                        int(b * 0.45 + light_bg[2] * 0.55),
                    )
        diff_disp = diff_im.resize((cw, ch), Image.NEAREST)

        row_w = 4 * cw + 5 * pad
        row_h = row_hdr_h + col_hdr_h + ch + pad
        max_row_w = max(max_row_w, row_w)

        row_canvas = Image.new("RGB", (row_w, row_h), (248, 249, 252))
        dr = ImageDraw.Draw(row_canvas)
        dr.rectangle([0, 0, row_w, row_hdr_h], fill=(42, 38, 62))
        dr.text((pad, 8), item["row_title"], fill=(248, 244, 255), font=f_row)

        col_specs = [
            ("原视频帧（同尺度）", raw_disp),
            ("现在的还原结果（颜色漫水）", old_disp),
            ("SAM3 新结果", sam_disp),
            (f"差异（绿=多出+{item['green_px']} / 红=少掉-{item['red_px']}）", diff_disp),
        ]
        for ci, (clbl, cimg) in enumerate(col_specs):
            x0 = pad + ci * (cw + pad)
            y0 = row_hdr_h + col_hdr_h
            dr.text((x0 + 2, row_hdr_h + 6), clbl, fill=(36, 32, 54), font=f_col)
            row_canvas.paste(cimg, (x0, y0))
            dr.rectangle([x0 - 1, y0 - 1, x0 + cw, y0 + ch], outline=(160, 155, 185), width=2)

        rendered_rows.append(row_canvas)

    total_h = title_h + sum(r.height + pad for r in rendered_rows) + pad
    sheet = Image.new("RGB", (max_row_w, total_h), (236, 238, 245))
    dr = ImageDraw.Draw(sheet)
    dr.rectangle([0, 0, max_row_w, title_h], fill=(28, 26, 42))
    dr.text(
        (pad, 15),
        f"SAM3 去背景小实验对比图（{scale}× 最近邻 · 浅色背景 · 绿=SAM3多出 红=SAM3少掉）",
        fill=(248, 244, 255),
        font=f_title,
    )
    cy = title_h + pad // 2
    for r in rendered_rows:
        sheet.paste(r, (0, cy))
        cy += r.height + pad

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(".tmp.png")
    sheet.save(tmp)
    tmp.replace(out_path)


def run_spike(
    checkpoint: str = DEFAULT_CKPT,
    cov_thresh: float = 0.50,
    conf_thresh: float = 0.30,
    device: str = "cuda",
) -> Dict:
    if device == "cuda" and not torch.cuda.is_available():
        device = "cpu"

    t_load0 = time.perf_counter()
    model = build_sam3_image_model(
        checkpoint_path=checkpoint,
        device=device,
        load_from_HF=False,
    )
    processor = Sam3Processor(model, device=device, confidence_threshold=conf_thresh)
    t_load = time.perf_counter() - t_load0
    gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "CPU"
    print(f"SAM3 loaded on {device} ({gpu_name}) in {t_load:.2f}s | cov_thresh={cov_thresh:.2f}")

    rows_data = []
    report_items = []

    for spec in SPIKE_SPECS:
        name = spec["name"]
        frame_path: Path = spec["frame"]
        pil_img = Image.open(frame_path).convert("RGB")
        W, H = pil_img.size

        # 1. Measure exact pixel grid on the target character ROI
        if spec["fixed_scale"] is not None:
            fs = spec["fixed_scale"]
            ginfo = restore.fine_detect_grid(
                frame_path,
                roi=spec["grid_roi"],
                coarse_min=fs - 0.15,
                coarse_max=fs + 0.15,
                fine_half=0.04,
                fine_step=0.002,
            )
        else:
            smin, smax = spec["coarse"]
            ginfo = restore.fine_detect_grid(
                frame_path, roi=spec["grid_roi"], coarse_min=smin, coarse_max=smax
            )

        # 2. Run SAM3 on full-resolution video frame
        mask_hw, meta = predict_sam3_target_mask(
            processor=processor,
            pil_img=pil_img,
            prompt_box=spec["prompt_box"],
            prompt_text=spec["prompt_text"],
            device=device,
        )

        # 3. Save full-resolution overlay image
        save_overlay_image(pil_img, mask_hw, spec["prompt_box"], meta["selected_box"], spec["overlay"])

        # 4. Downsample SAM3 mask to native 1x pixel grid by cell coverage + center RGB + palette quantization
        sam_grid_rgba, sam_k0x, sam_k0y, _ = downsample_mask_and_rgb_on_grid(
            pil_img, mask_hw, ginfo, cov_thresh=cov_thresh
        )

        # Save trimmed/placed SAM3 sprite to art/source/sam/<who>/<anim>-0.png (never touching existing sprites!)
        bb = sam_grid_rgba.getbbox()
        if bb is None:
            raise RuntimeError(f"SAM3 downsampled mask is empty for {name}")
        trimmed = sam_grid_rgba.crop(bb)
        tw, th = trimmed.size
        hint_w, hint_h, hint_bl = spec["canvas_hint"]
        out_w = max(hint_w, tw)
        out_h = max(hint_h, th + 2)
        out_bl = out_h - 1 if out_h > hint_h else hint_bl
        sam_saved = restore.crop_and_place_on_canvas(sam_grid_rgba, canvas_w=out_w, canvas_h=out_h, baseline=out_bl)
        spec["out"].parent.mkdir(parents=True, exist_ok=True)
        sam_saved.save(spec["out"])

        # 5. Run check.py on the saved SAM3 sprite
        chk = sprite_check.check_sprite(spec["out"], max_colors=48)

        # 6. Align existing sprite and SAM3 grid sprite on their exact shared video-grid coordinates
        old_sp = Image.open(spec["existing"]).convert("RGBA")
        old_k0x, old_k0y = align_sprite_to_grid(
            old_sp, pil_img, ginfo, sam_k0x, sam_k0y, sam_grid_rgba.width, sam_grid_rgba.height
        )

        # Tight grid bounds of old_sp and sam_grid_rgba
        old_bb = old_sp.getbbox()
        sam_bb = sam_grid_rgba.getbbox()
        uk0x = min(old_k0x + old_bb[0], sam_k0x + sam_bb[0]) - 2
        uk0y = min(old_k0y + old_bb[1], sam_k0y + sam_bb[1]) - 2
        uk1x = max(old_k0x + old_bb[2], sam_k0x + sam_bb[2]) + 2
        uk1y = max(old_k0y + old_bb[3], sam_k0y + sam_bb[3]) + 2
        uw = uk1x - uk0x
        uh = uk1y - uk0y

        old_aligned = Image.new("RGBA", (uw, uh), (0, 0, 0, 0))
        old_aligned.paste(old_sp, (old_k0x - uk0x, old_k0y - uk0y), old_sp)

        sam_aligned = Image.new("RGBA", (uw, uh), (0, 0, 0, 0))
        sam_aligned.paste(sam_grid_rgba, (sam_k0x - uk0x, sam_k0y - uk0y), sam_grid_rgba)

        # Count green (SAM3 added) and red (SAM3 lost) pixels
        opx = old_aligned.load()
        spx = sam_aligned.load()
        green_px = 0
        red_px = 0
        for y in range(uh):
            for x in range(uw):
                in_old = opx[x, y][3] >= 128
                in_sam = spx[x, y][3] >= 128
                if in_sam and not in_old:
                    green_px += 1
                elif in_old and not in_sam:
                    red_px += 1

        # Crop exact matching full-res region for Col 1
        vx0 = max(0, int(round(ginfo["ox"] + uk0x * ginfo["sx"])))
        vy0 = max(0, int(round(ginfo["oy"] + uk0y * ginfo["sy"])))
        vx1 = min(W, int(round(ginfo["ox"] + uk1x * ginfo["sx"])))
        vy1 = min(H, int(round(ginfo["oy"] + uk1y * ginfo["sy"])))
        raw_crop = pil_img.crop((vx0, vy0, vx1, vy1))

        row_title = (
            f"{name} | mode={meta['mode']} score={meta['score']} cov>={cov_thresh:.2f} | "
            f"time={meta['t_total_s']:.2f}s (enc {meta['t_encode_s']:.2f}s + dec {meta['t_decode_s']:.2f}s) | "
            f"check={'PASS' if chk['pass'] else 'FAIL'} orphan={chk['orphan_px']} comp={len(chk['components_8'])} colors={chk['color_count']}/48"
        )
        rows_data.append({
            "name": name,
            "union_size": (uw, uh),
            "raw_crop": raw_crop,
            "old_aligned": old_aligned,
            "sam_aligned": sam_aligned,
            "green_px": green_px,
            "red_px": red_px,
            "row_title": row_title,
        })

        item_summary = {
            "name": name,
            "out": str(spec["out"]),
            "overlay": str(spec["overlay"]),
            "grid": {"sx": ginfo["sx"], "sy": ginfo["sy"], "ox": ginfo["ox"], "oy": ginfo["oy"]},
            "sam3": meta,
            "cov_thresh": cov_thresh,
            "diff_vs_existing": {"green_added": green_px, "red_lost": red_px},
            "check": chk,
        }
        report_items.append(item_summary)
        print(
            f"[{name:14s}] {meta['mode']} score={meta['score']} t={meta['t_total_s']:.3f}s | "
            f"green=+{green_px} red=-{red_px} | "
            f"size={chk['size'][0]}x{chk['size'][1]} bbox={chk['bbox_size'][0]}x{chk['bbox_size'][1]} "
            f"orphan={chk['orphan_px']} comp={len(chk['components_8'])} colors={chk['color_count']}/48 pass={chk['pass']}"
        )

    build_spike_comparison_sheet(rows_data, SPIKE_SHEET_PATH, scale=8)
    summary = {
        "device": device,
        "gpu_name": gpu_name,
        "model_load_s": round(t_load, 2),
        "cov_thresh": cov_thresh,
        "conf_thresh": conf_thresh,
        "items": report_items,
    }
    (SAM_OUT_DIR / "spike_summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(f"\nSaved comparison sheet: {SPIKE_SHEET_PATH}")
    return summary


def main():
    parser = argparse.ArgumentParser(description="Run SAM3 mask spike on 3 target frames.")
    parser.add_argument("--checkpoint", type=str, default=DEFAULT_CKPT)
    parser.add_argument("--cov-thresh", type=float, default=0.50, help="Art-pixel coverage threshold (0..1)")
    parser.add_argument("--conf-thresh", type=float, default=0.30, help="SAM3 confidence threshold")
    parser.add_argument("--device", type=str, default="cuda", choices=["cuda", "cpu"])
    args = parser.parse_args()
    run_spike(
        checkpoint=args.checkpoint,
        cov_thresh=args.cov_thresh,
        conf_thresh=args.conf_thresh,
        device=args.device,
    )


if __name__ == "__main__":
    main()
