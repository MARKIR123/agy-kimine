#!/usr/bin/env python3
"""Generate per-pixel physics region maps for puppet base frames idle-0/1.

Produces:
  - art/source/puppet/base/idle-0.regions.png
  - art/source/puppet/base/idle-1.regions.png
  - art/source/regions-review-8x.png (8x overlay + legend for visual inspection)

Region labels (encoded as canonical RGB colors):
  0: transparent (0, 0, 0, 0)
  1: body   (110, 118, 138)
  2: hair_l ( 80, 165, 255)
  3: hair_r (255, 110, 210)
  4: tail   (255, 175,  55)
  5: ahoge  ( 80, 240, 150)
  6: skirt  (250, 230,  80)
  7: ear_l  (160, 120, 255)
  8: ear_r  ( 80, 235, 235)
"""

from __future__ import annotations

import argparse
from collections import deque
from pathlib import Path
from typing import Dict, Set, Tuple

import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE = Path("G:/hz/codes/agy-mascot/art/source")
DEFAULT_OUT_DIR = REPO_ROOT / "art" / "source" / "puppet" / "base"
DEFAULT_REVIEW = REPO_ROOT / "art" / "source" / "regions-review-8x.png"

REGION_IDS: Dict[str, int] = {
    "empty": 0,
    "body": 1,
    "hair_l": 2,
    "hair_r": 3,
    "tail": 4,
    "ahoge": 5,
    "skirt": 6,
    "ear_l": 7,
    "ear_r": 8,
}

REGION_COLORS: Dict[int, Tuple[int, int, int, int]] = {
    0: (0, 0, 0, 0),
    1: (110, 118, 138, 255),  # body
    2: (80, 165, 255, 255),   # hair_l
    3: (255, 110, 210, 255),  # hair_r
    4: (255, 175, 55, 255),   # tail
    5: (80, 240, 150, 255),   # ahoge
    6: (250, 230, 80, 255),   # skirt
    7: (160, 120, 255, 255),  # ear_l
    8: (80, 235, 235, 255),   # ear_r
}

OUTLINE_RGB = (27, 20, 46)  # #1b142e

HAIR_COLORS: Set[Tuple[int, int, int]] = {
    (52, 35, 78),    # #34234e
    (84, 76, 142),   # #544c8e
    (86, 56, 114),   # #563872
    (112, 102, 208), # #7066d0
    (138, 128, 232), # #8a80e8
    (142, 86, 184),  # #8e56b8
    (166, 112, 212), # #a670d4
    (166, 164, 254), # #a6a4fe
    (194, 132, 230), # #c284e6
    (194, 192, 255), # #c2c0ff
    (198, 160, 253), # #c6a0fd
    (216, 134, 224), # #d886e0
    (220, 168, 252), # #dca8fc
    (224, 174, 248), # #e0aef8
    (247, 178, 251), # #f7b2fb
    (255, 206, 252), # #ffcefc
}

SKIN_COLORS: Set[Tuple[int, int, int]] = {
    (254, 234, 225), # #feeae1
    (247, 210, 204), # #f7d2cc
    (255, 204, 214), # #ffccd6
    (250, 180, 183), # #fab4b7
    (242, 146, 166), # #f292a6
    (218, 128, 150), # #da8096
}

WHITE_COLORS: Set[Tuple[int, int, int]] = {
    (253, 250, 255), # #fdfaff
    (232, 224, 246), # #e8e0f6
    (204, 192, 228), # #ccc0e4
    (168, 154, 204), # #a89acc
}

NAVY_GOLD_COLORS: Set[Tuple[int, int, int]] = {
    (41, 35, 78),    # #29234e
    (58, 52, 108),   # #3a346c
    (84, 76, 142),   # #544c8e
    (198, 158, 76),  # #c69e4c
    (246, 216, 122), # #f6d87a
}


def color_mask(rgba: np.ndarray, palette: Set[Tuple[int, int, int]]) -> np.ndarray:
    opaque = rgba[..., 3] > 0
    out = np.zeros(rgba.shape[:2], dtype=bool)
    r, g, b = rgba[..., 0], rgba[..., 1], rgba[..., 2]
    for cr, cg, cb in palette:
        out |= (r == cr) & (g == cg) & (b == cb)
    return out & opaque


def flood_from_seeds(allowed: np.ndarray, seeds: np.ndarray) -> np.ndarray:
    h, w = allowed.shape
    visited = np.zeros((h, w), dtype=bool)
    q: deque[Tuple[int, int]] = deque()
    sy, sx = np.where(allowed & seeds)
    for y, x in zip(sy.tolist(), sx.tolist()):
        visited[y, x] = True
        q.append((y, x))
    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and allowed[ny, nx] and not visited[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))
    return visited


def classify_base_regions(rgba: np.ndarray, head_dy: int = 0) -> np.ndarray:
    """Classify opaque pixels on an 87x130 puppet base frame into region IDs."""
    h, w = rgba.shape[:2]
    opaque = rgba[..., 3] > 0
    labels = np.zeros((h, w), dtype=np.uint8)
    labels[opaque] = REGION_IDS["body"]

    yy, xx = np.mgrid[0:h, 0:w]
    hair_px = color_mask(rgba, HAIR_COLORS)
    skin_px = color_mask(rgba, SKIN_COLORS)
    white_px = color_mask(rgba, WHITE_COLORS)
    navy_gold_px = color_mask(rgba, NAVY_GOLD_COLORS)
    outline_px = opaque & (rgba[..., 0] == OUTLINE_RGB[0]) & (rgba[..., 1] == OUTLINE_RGB[1]) & (rgba[..., 2] == OUTLINE_RGB[2])

    # 1. Ahoge: above crown (y <= 15 + head_dy, x in 33..48)
    ahoge_zone = opaque & (yy <= 15 + head_dy) & (xx >= 33) & (xx <= 48)
    ahoge_seed = ahoge_zone & (yy <= 12 + head_dy)
    ahoge_mask = flood_from_seeds(ahoge_zone, ahoge_seed)
    labels[ahoge_mask] = REGION_IDS["ahoge"]

    # 2. Flowing side hair (hair_l & hair_r):
    # Starts below hair buns / cheeks (y >= 48 + head_dy), strictly hair colors,
    # grown from outer flowing strands so torso bow and sleeves remain untouched.
    sleeve_left_bound = np.where(yy < 65 + head_dy, 31, np.maximum(15, 32 - (yy - (65 + head_dy)) * 0.62))
    sleeve_right_bound = np.where(yy < 65 + head_dy, 56, np.minimum(72, 55 + (yy - (65 + head_dy)) * 0.62))

    # Left flowing hair: lower beside cheeks (y>=54) so cheek locks stay attached,
    # higher on outer loose waves (y>=48 for x<=21)
    hair_l_min_y = np.where(xx <= 21, 48 + head_dy, 54 + head_dy)
    hair_l_allowed = (
        hair_px
        & (yy >= hair_l_min_y)
        & (yy <= 95 + head_dy)
        & (xx <= 31)
        & ((xx <= sleeve_left_bound + 1) | (yy <= 66 + head_dy))
    )
    hair_l_seeds = hair_l_allowed & ((xx <= 21) | ((yy >= 56 + head_dy) & (yy <= 64 + head_dy) & (xx <= 27)))
    hair_l_mask = flood_from_seeds(hair_l_allowed, hair_l_seeds)

    # Right flowing hair
    hair_r_min_y = np.where(xx >= 66, 48 + head_dy, 54 + head_dy)
    hair_r_allowed = (
        hair_px
        & (yy >= hair_r_min_y)
        & (yy <= 96 + head_dy)
        & (xx >= 56)
        & ((xx >= sleeve_right_bound - 1) | (yy <= 66 + head_dy))
    )
    hair_r_seeds = hair_r_allowed & ((xx >= 66) | ((yy >= 56 + head_dy) & (yy <= 64 + head_dy) & (xx >= 60)))
    hair_r_mask = flood_from_seeds(hair_r_allowed, hair_r_seeds)

    # Fill 1-2px enclosed holes inside hair_l / hair_r (e.g., tiny gold/white glints inside hair)
    for mask_ref in (hair_l_mask, hair_r_mask):
        pad = np.pad(mask_ref, 1, mode="constant", constant_values=False)
        n4 = (
            pad[:-2, 1:-1].astype(np.int8)
            + pad[2:, 1:-1].astype(np.int8)
            + pad[1:-1, :-2].astype(np.int8)
            + pad[1:-1, 2:].astype(np.int8)
        )
        mask_ref |= opaque & (n4 >= 3) & (~white_px) & (~skin_px)

    # Attach outer dark outline pixels bordering hair_l / hair_r (excluding those touching sleeves/skin)
    non_hair_body = (white_px | skin_px | navy_gold_px) & (~hair_l_mask) & (~hair_r_mask)
    for mask, rid in ((hair_l_mask, REGION_IDS["hair_l"]), (hair_r_mask, REGION_IDS["hair_r"])):
        pad_m = np.pad(mask, 1, mode="constant", constant_values=False)
        adj_hair = pad_m[:-2, 1:-1] | pad_m[2:, 1:-1] | pad_m[1:-1, :-2] | pad_m[1:-1, 2:]
        pad_b = np.pad(non_hair_body, 1, mode="constant", constant_values=False)
        adj_body = pad_b[:-2, 1:-1] | pad_b[2:, 1:-1] | pad_b[1:-1, :-2] | pad_b[1:-1, 2:]
        hair_outline = outline_px & adj_hair & (~adj_body) & (yy >= 48 + head_dy)
        labels[mask | hair_outline] = rid

    # 3. Skirt: navy pleated skirt + gold hem + white lace ruffle (y = 81..105)
    # Exclude hands (skin pixels on outer sides x<27 or x>60) while keeping interior star highlights!
    skirt_y0 = 81 + head_dy
    skirt_y_ruffle = 95
    skirt_y1 = 105
    upper_x0 = np.maximum(28, 34 - np.maximum(0, yy - skirt_y0) * 0.5)
    upper_x1 = np.minimum(59, 53 + np.maximum(0, yy - skirt_y0) * 0.5)
    in_upper_skirt = (yy >= skirt_y0) & (yy < skirt_y_ruffle) & (xx >= upper_x0) & (xx <= upper_x1)
    in_lower_ruffle = (yy >= skirt_y_ruffle) & (yy <= skirt_y1) & (xx >= 20) & (xx <= 68)
    hand_skin = skin_px & ((xx <= 27) | (xx >= 60))

    skirt_allowed = (
        opaque
        & (in_upper_skirt | in_lower_ruffle)
        & (~hand_skin)
        & (labels == REGION_IDS["body"])
    )
    skirt_seed = skirt_allowed & (yy >= 84) & (yy <= 101) & (xx >= 35) & (xx <= 52)
    skirt_mask = flood_from_seeds(skirt_allowed, skirt_seed)
    labels[skirt_mask] = REGION_IDS["skirt"]

    return labels


def overlay_puppet_part_regions(
    labels: np.ndarray,
    ears_rgba: np.ndarray | None = None,
    ears_anchor: Tuple[int, int] = (17, 12),
    tail_rgba: np.ndarray | None = None,
    tail_anchor: Tuple[int, int] = (55, 96),
) -> np.ndarray:
    """Produce a composed region map including tail and ears puppet parts."""
    out = labels.copy()
    h, w = out.shape

    if tail_rgba is not None:
        th, tw = tail_rgba.shape[:2]
        tx, ty = tail_anchor
        for py in range(th):
            y = ty + py
            if not (0 <= y < h):
                continue
            for px in range(tw):
                x = tx + px
                if 0 <= x < w and tail_rgba[py, px, 3] > 0 and out[y, x] == 0:
                    out[y, x] = REGION_IDS["tail"]

    if ears_rgba is not None:
        eh, ew = ears_rgba.shape[:2]
        ex, ey = ears_anchor
        for py in range(eh):
            y = ey + py
            if not (0 <= y < h):
                continue
            for px in range(ew):
                x = ex + px
                if 0 <= x < w and ears_rgba[py, px, 3] > 0:
                    out[y, x] = REGION_IDS["ear_l"] if x < 43 else REGION_IDS["ear_r"]

    return out


def labels_to_rgba(labels: np.ndarray) -> np.ndarray:
    h, w = labels.shape
    out = np.zeros((h, w, 4), dtype=np.uint8)
    for rid, col in REGION_COLORS.items():
        if rid == 0:
            continue
        out[labels == rid] = col
    return out


def build_review_sheet(
    pairs: list[Tuple[str, Image.Image, np.ndarray]],
    scale: int = 8,
) -> Image.Image:
    """Build an 8x review image showing source, 50% overlay, and solid region map."""
    w, h = 87, 130
    sw, sh = w * scale, h * scale
    pad = 16
    legend_h = 56
    cols = 3  # original | overlay | pure regions
    rows = len(pairs)
    canvas_w = pad + cols * (sw + pad)
    canvas_h = legend_h + pad + rows * (sh + 28 + pad)
    sheet = Image.new("RGBA", (canvas_w, canvas_h), (26, 22, 40, 255))
    draw = ImageDraw.Draw(sheet)

    # Legend bar
    lx = pad
    ly = 16
    draw.text((lx, 2), "Region Labels (8x Review: Original | 55% Overlay | Pure Regions)", fill=(245, 240, 255, 255))
    for name in ("body", "hair_l", "hair_r", "tail", "ahoge", "skirt", "ear_l", "ear_r"):
        col = REGION_COLORS[REGION_IDS[name]]
        draw.rectangle([lx, ly + 8, lx + 18, ly + 26], fill=col, outline=(255, 255, 255, 255))
        draw.text((lx + 24, ly + 10), name, fill=(235, 230, 250, 255))
        lx += 115

    for r_idx, (title, comp_img, labels) in enumerate(pairs):
        y0 = legend_h + pad + r_idx * (sh + 28 + pad)
        draw.text((pad, y0), title, fill=(255, 225, 160, 255))
        img_y = y0 + 20

        # 1. Original
        orig_big = comp_img.resize((sw, sh), Image.NEAREST)
        sheet.alpha_composite(orig_big, (pad, img_y))

        # 2. 55% Overlay
        reg_rgba = labels_to_rgba(labels)
        reg_img = Image.fromarray(reg_rgba, "RGBA")
        reg_overlay = reg_rgba.copy()
        reg_overlay[reg_overlay[..., 3] > 0, 3] = 145
        overlay_comp = comp_img.copy()
        overlay_comp.alpha_composite(Image.fromarray(reg_overlay, "RGBA"))
        sheet.alpha_composite(overlay_comp.resize((sw, sh), Image.NEAREST), (pad + sw + pad, img_y))

        # 3. Pure region labels
        sheet.alpha_composite(reg_img.resize((sw, sh), Image.NEAREST), (pad + 2 * (sw + pad), img_y))

    return sheet


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate physics region maps for idle-0/1.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--review", type=Path, default=DEFAULT_REVIEW)
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    args.review.parent.mkdir(parents=True, exist_ok=True)

    ears_path = args.source / "puppet" / "parts" / "ears" / "up.png"
    tail_path = args.source / "puppet" / "parts" / "tail" / "rest.png"
    ears_img = Image.open(ears_path).convert("RGBA") if ears_path.exists() else None
    tail_img = Image.open(tail_path).convert("RGBA") if tail_path.exists() else None
    ears_arr = np.array(ears_img) if ears_img is not None else None
    tail_arr = np.array(tail_img) if tail_img is not None else None

    review_pairs = []
    for idx, head_dy in ((0, 0), (1, 1)):
        base_path = args.source / "puppet" / "base" / f"idle-{idx}.png"
        base_img = Image.open(base_path).convert("RGBA")
        base_arr = np.array(base_img)

        base_labels = classify_base_regions(base_arr, head_dy=head_dy)
        out_path = args.out_dir / f"idle-{idx}.regions.png"
        Image.fromarray(labels_to_rgba(base_labels), "RGBA").save(out_path)

        # Composed image & composed region map (including ears/up + tail/rest) for review
        comp = Image.new("RGBA", base_img.size, (0, 0, 0, 0))
        if tail_img is not None:
            comp.alpha_composite(tail_img, (55, 96))
        comp.alpha_composite(base_img, (0, 0))
        if ears_img is not None:
            comp.alpha_composite(ears_img, (17, 12 + head_dy))

        comp_labels = overlay_puppet_part_regions(
            base_labels,
            ears_rgba=ears_arr,
            ears_anchor=(17, 12 + head_dy),
            tail_rgba=tail_arr,
            tail_anchor=(55, 96),
        )
        counts = {name: int((comp_labels == rid).sum()) for name, rid in REGION_IDS.items() if rid > 0}
        print(f"idle-{idx}.regions.png -> {out_path} | counts: {counts}")
        review_pairs.append((f"idle-{idx} (headOffset dy={head_dy})", comp, comp_labels))

    sheet = build_review_sheet(review_pairs, scale=8)
    sheet.save(args.review)
    print(f"Saved 8x region review -> {args.review.resolve()}")


if __name__ == "__main__":
    main()
