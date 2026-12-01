#!/usr/bin/env python3
"""
Restore big/sulk back-view sprite from BV1jdyyzUEsb (005.8s–007.0s) using
pxlib + SAM3 hybrid segmentation, derive the STYLE.md 1px breathe frame,
validate with check.py, and render art/source/a4/sulk/review-sulk.png (8x).

Usage (run inside the `sam3` conda environment):
    X:/ProgramData/Anaconda3/envs/sam3/python.exe art/tools/restore_sulk_sam.py
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, Optional

import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check as sprite_check  # noqa: E402
import restore  # noqa: E402
from pxlib import (  # noqa: E402
    clean_orphans_and_align,
    load_palette,
    quantize_to_ref_palette,
    scale_sprite_checked,
)
from pxlib.bg_clean import keep_main_component_and_strip_orphans  # noqa: E402
from pxlib.sam_backend import run_sam3_video_extract  # noqa: E402

READONLY_IDLE0 = Path("G:/hz/codes/agy-mascot/art/source/big/idle-0.png")
FRAMES_DIR = REPO_ROOT / "art" / "source" / "frames" / "BV1jdyyzUEsb"
SULK_OUT_DIR = REPO_ROOT / "art" / "source" / "a4" / "sulk"

DEFAULT_FRAME_TS = "006.6"
DEFAULT_GRID_ROI = (260, 180, 620, 710)
DEFAULT_PROMPT_BOX = [280, 240, 585, 706]


def make_breathe_frame(sprite: Image.Image, drop_row: int = 88) -> Image.Image:
    """Apply STYLE.md 1px breathe shift (compress 1 torso row, shift head/hair/bow down 1px)."""
    sp1 = restore.make_breathe_frame(sprite, drop_row=drop_row)
    arr = np.array(sp1, dtype=np.uint8)
    m = keep_main_component_and_strip_orphans(arr[..., 3] > 0)
    arr[~m] = (0, 0, 0, 0)
    return Image.fromarray(arr)


def build_review_sulk_sheet(
    raw_video_crop: Image.Image,
    restore0: Image.Image,
    restore1: Image.Image,
    idle0: Image.Image,
    out_path: Path,
    meta_text: str,
    scale: int = 8,
) -> None:
    """Render 8x comparison sheet (light & dark bg): Video | restore-0 | restore-1 | idle-0."""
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
    draw.text(
        (pad, 25),
        "Col 1: Video Ref 006.6s (same height)   |   Col 2: restore-0 (87x130)   |   Col 3: restore-1 (breathe)   |   Col 4: idle-0 Ref (87x130)",
        fill=(200, 204, 224, 255),
    )

    bb0 = restore0.getbbox()
    bh0 = (bb0[3] - bb0[1]) * scale
    raw_w_sc = int(round(raw_video_crop.width * (bh0 / float(raw_video_crop.height))))
    raw_up = raw_video_crop.convert("RGBA").resize((raw_w_sc, bh0), Image.NEAREST)

    groups = [
        ("Light Background Group (8x)", (246, 248, 252, 255), (28, 32, 48, 255), (176, 184, 204, 255)),
        ("Dark Background Group (8x)", (32, 30, 48, 255), (240, 242, 252, 255), (86, 84, 114, 255)),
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
                cell.alpha_composite(sp.resize((cw, ch), Image.NEAREST), (0, 0))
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
    resize_to: Optional[int] = 128,
    drop_row: int = 88,
    sam_ckpt: Optional[str] = None,
    device: str = "cuda",
) -> Dict:
    idle_pal = load_palette(READONLY_IDLE0)
    idle0_im = Image.open(READONLY_IDLE0).convert("RGBA")
    frame_path = FRAMES_DIR / f"{frame_ts}.png"

    sam_res = run_sam3_video_extract(
        frame_path=frame_path,
        grid_roi=DEFAULT_GRID_ROI,
        prompt_box=DEFAULT_PROMPT_BOX,
        mode="bright_bg",
        fixed_scale=4.0,
        cov_thresh=cov_thresh,
        conf_thresh=conf_thresh,
        sam_ckpt=sam_ckpt,
        clean_sulk_pockets=True,
        device=device,
    )
    native_rgba = sam_res["native_rgba"]
    quant_arr, new_cols = quantize_to_ref_palette(
        np.array(native_rgba, dtype=np.uint8),
        idle_pal,
        new_color_thresh=42.0,
        max_colors=48,
        min_cluster_px=6,
    )
    scaled_im, scale_warn = scale_sprite_checked(Image.fromarray(quant_arr), resize_to=resize_to)
    restore0 = Image.fromarray(
        clean_orphans_and_align(np.array(scaled_im, dtype=np.uint8), target_h=130, baseline_y=129, min_w=87)
    )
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
        f"frame=BV1jd/{frame_ts}s  box={DEFAULT_PROMPT_BOX}  score={sam_res['meta']['score']}  "
        f"cov>={cov_thresh:.2f}  native={native_rgba.width}x{native_rgba.height} -> "
        f"{scaled_im.width}x{scaled_im.height}  col={chk0['color_count']}/48"
    )
    build_review_sulk_sheet(sam_res["raw_video_crop"], restore0, restore1, idle0_im, prev_p, meta_text=meta_text, scale=8)

    g = sam_res["ginfo"]
    summary = {
        "frame": str(frame_path),
        "prompt_box": DEFAULT_PROMPT_BOX,
        "cov_thresh": cov_thresh,
        "conf_thresh": conf_thresh,
        "sam3_meta": sam_res["meta"],
        "grid": {"sx": g["sx"], "sy": g["sy"], "ox": g["ox"], "oy": g["oy"]},
        "native_bbox": [native_rgba.width, native_rgba.height],
        "scaled_bbox": [scaled_im.width, scaled_im.height],
        "scale_warning": scale_warn,
        "clean_stats": sam_res["clean_stats"],
        "extra_colors": [f"#{r:02x}{g:02x}{b:02x}" for r, g, b in new_cols],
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
    parser.add_argument("--resize-to", type=int, default=128)
    parser.add_argument("--drop-row", type=int, default=88)
    parser.add_argument("--sam-ckpt", default=None)
    parser.add_argument("--device", default="cuda", choices=["cuda", "cpu"])
    args = parser.parse_args()
    summary = run_restore_sulk(
        frame_ts=args.frame_ts,
        cov_thresh=args.cov_thresh,
        conf_thresh=args.conf_thresh,
        resize_to=args.resize_to,
        drop_row=args.drop_row,
        sam_ckpt=args.sam_ckpt,
        device=args.device,
    )
    ok = summary["check_restore0"]["pass"] and summary["check_restore1"]["pass"]
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
