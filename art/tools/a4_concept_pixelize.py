#!/usr/bin/env python3
"""
Task A4 Concept-First Pixelization Pipeline (delegates shared logic to art/tools/pxlib):
  1. Measures each generated concept image's pixel-art grid (pitch & phase) using pxlib.
  2. Performs edge-aligned grid cell downsampling (inner-core median) back to native pixels.
  3. Removes the flat white background cleanly via border flood-fill + 1px doorway barrier.
  4. Quantizes to idle-0.png's 39-color palette (+ optional frame-specific colors <= 48).
  5. Cleans orphans, aligns foot baseline to y=129, checks with check.py, and renders review.
"""

import sys
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
BASE_IDLE = Path("G:/hz/codes/agy-mascot/art/source/big/idle-0.png")
CONCEPT_DIR = REPO_ROOT / "art" / "source" / "a4" / "concept"
REVIEW_PATH = REPO_ROOT / "art" / "source" / "a4" / "review-a4-batch1b.png"

sys.path.insert(0, str(REPO_ROOT / "art" / "tools"))
import check as sprite_check  # noqa: E402
from pxlib import (  # noqa: E402
    build_edge_locked_lines,
    clean_orphans_and_align,
    detect_grid_params,
    downsample_on_grid,
    load_palette,
    quantize_to_ref_palette as quantize_to_idle_palette,
    remove_white_background,
)


def load_idle_palette() -> np.ndarray:
    return load_palette(BASE_IDLE)


def build_review_sheet(
    records: Dict[str, List[Tuple[int, Path, Path]]],
    out_path: Path,
) -> None:
    """
    Build art/source/a4/review-a4-batch1b.png on clean light background:
      1 row per action (pet_enjoy, hiss):
      Col 0: idle-0 (4x) | Cols 1-4: gen-1..4 concept originals | Cols 5-8: px-1..4 (4x)
    """
    idle0 = Image.open(BASE_IDLE).convert("RGBA")
    px_scale = 4
    cell_h = 134 * px_scale
    cell_w = 96 * px_scale
    pad = 14
    hdr_h = 34
    lbl_h = 22

    n_cols = 1 + 4 + 4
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
            Image.fromarray(final).save(px_p)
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


__all__ = [
    "build_edge_locked_lines",
    "build_review_sheet",
    "clean_orphans_and_align",
    "detect_grid_params",
    "downsample_on_grid",
    "load_idle_palette",
    "quantize_to_idle_palette",
    "remove_white_background",
]


if __name__ == "__main__":
    raise SystemExit(main())
