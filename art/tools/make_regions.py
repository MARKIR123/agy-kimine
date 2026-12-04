#!/usr/bin/env python3
"""Generate per-pixel physics region maps for every puppet base frame.

Scans `<source>/puppet/base/*.png` (skipping auxiliary maps like `*.regions.png`
and `*.depth*.png`) and writes `<frame>.regions.png` to `--out-dir`. Existing
region maps marked as manual overrides (via PNG text metadata
`regions_source=manual` / `manual=true` or a sidecar `<frame>.regions.manual`
file) are preserved unless `--force` is passed.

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
import json
from collections import deque
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

import numpy as np
from PIL import Image, ImageDraw, PngImagePlugin

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE = Path("G:/hz/codes/agy-mascot/art/source")
DEFAULT_OUT_DIR = REPO_ROOT / "art" / "source" / "puppet" / "base"
DEFAULT_RIG = REPO_ROOT / "art" / "puppet" / "rig.json"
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


def classify_base_regions(
    rgba: np.ndarray,
    head_dy: int = 0,
    anchor: Optional[Tuple[float, float]] = None,
) -> np.ndarray:
    """Classify opaque pixels on a puppet base frame into region IDs."""
    h, w = rgba.shape[:2]
    opaque = rgba[..., 3] > 0
    labels = np.zeros((h, w), dtype=np.uint8)
    labels[opaque] = REGION_IDS["body"]

    yy, xx = np.mgrid[0:h, 0:w]
    if w != 87:
        center_dx = int(round(anchor[0] - 43.0)) if anchor is not None else int(round((w - 87) / 2.0))
    else:
        center_dx = 0
    xx_ref = xx - center_dx
    skirt_dy = h - 130 if h != 130 else 0

    hair_px = color_mask(rgba, HAIR_COLORS)
    skin_px = color_mask(rgba, SKIN_COLORS)
    white_px = color_mask(rgba, WHITE_COLORS)
    navy_gold_px = color_mask(rgba, NAVY_GOLD_COLORS)
    outline_px = opaque & (rgba[..., 0] == OUTLINE_RGB[0]) & (rgba[..., 1] == OUTLINE_RGB[1]) & (rgba[..., 2] == OUTLINE_RGB[2])

    # 1. Ahoge: above crown (y <= 15 + head_dy, x_ref in 33..48)
    ahoge_zone = opaque & (yy <= 15 + head_dy) & (xx_ref >= 33) & (xx_ref <= 48)
    ahoge_seed = ahoge_zone & (yy <= 12 + head_dy)
    ahoge_mask = flood_from_seeds(ahoge_zone, ahoge_seed)
    labels[ahoge_mask] = REGION_IDS["ahoge"]

    # 2. Flowing side hair (hair_l & hair_r):
    # Starts below hair buns / cheeks (y >= 48 + head_dy), strictly hair colors,
    # grown from outer flowing strands so torso bow and sleeves remain untouched.
    sleeve_left_bound = np.where(yy < 65 + head_dy, 31, np.maximum(15, 32 - (yy - (65 + head_dy)) * 0.62))
    sleeve_right_bound = np.where(yy < 65 + head_dy, 56, np.minimum(72, 55 + (yy - (65 + head_dy)) * 0.62))

    # Left flowing hair: lower beside cheeks (y>=54) so cheek locks stay attached,
    # higher on outer loose waves (y>=48 for x_ref<=21)
    hair_l_min_y = np.where(xx_ref <= 21, 48 + head_dy, 54 + head_dy)
    hair_l_allowed = (
        hair_px
        & (yy >= hair_l_min_y)
        & (yy <= 95 + head_dy)
        & (xx_ref <= 31)
        & ((xx_ref <= sleeve_left_bound + 1) | (yy <= 66 + head_dy))
    )
    hair_l_seeds = hair_l_allowed & ((xx_ref <= 21) | ((yy >= 56 + head_dy) & (yy <= 64 + head_dy) & (xx_ref <= 27)))
    hair_l_mask = flood_from_seeds(hair_l_allowed, hair_l_seeds)

    # Right flowing hair
    hair_r_min_y = np.where(xx_ref >= 66, 48 + head_dy, 54 + head_dy)
    hair_r_allowed = (
        hair_px
        & (yy >= hair_r_min_y)
        & (yy <= 96 + head_dy)
        & (xx_ref >= 56)
        & ((xx_ref >= sleeve_right_bound - 1) | (yy <= 66 + head_dy))
    )
    hair_r_seeds = hair_r_allowed & ((xx_ref >= 66) | ((yy >= 56 + head_dy) & (yy <= 64 + head_dy) & (xx_ref >= 60)))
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

    # 3. Skirt: navy pleated skirt + gold hem + white lace ruffle (y = 81..105 + skirt_dy)
    # Exclude hands (skin pixels on outer sides x_ref<27 or x_ref>60) while keeping interior star highlights!
    skirt_y0 = 81 + head_dy + skirt_dy
    skirt_y_ruffle = 95 + skirt_dy
    skirt_y1 = 105 + skirt_dy
    upper_x0 = np.maximum(28, 34 - np.maximum(0, yy - skirt_y0) * 0.5)
    upper_x1 = np.minimum(59, 53 + np.maximum(0, yy - skirt_y0) * 0.5)
    in_upper_skirt = (yy >= skirt_y0) & (yy < skirt_y_ruffle) & (xx_ref >= upper_x0) & (xx_ref <= upper_x1)
    in_lower_ruffle = (yy >= skirt_y_ruffle) & (yy <= skirt_y1) & (xx_ref >= 20) & (xx_ref <= 68)
    hand_skin = skin_px & ((xx_ref <= 27) | (xx_ref >= 60))

    skirt_allowed = (
        opaque
        & (in_upper_skirt | in_lower_ruffle)
        & (~hand_skin)
        & (labels == REGION_IDS["body"])
    )
    skirt_seed = (
        skirt_allowed
        & (yy >= 84 + skirt_dy)
        & (yy <= 101 + skirt_dy)
        & (xx_ref >= 35)
        & (xx_ref <= 52)
    )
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


def discover_base_frames(base_dir: Path) -> List[Path]:
    """Return sorted puppet base frame PNGs, excluding auxiliary *.regions.png / *.depth*.png."""
    if not base_dir.is_dir():
        return []
    return sorted(
        p for p in base_dir.glob("*.png") if p.is_file() and "." not in p.stem
    )


def is_manual_region_override(region_path: Path) -> bool:
    """Return True if an existing <frame>.regions.png is marked as hand-edited."""
    if not region_path.is_file():
        return False
    if region_path.with_suffix(".manual").is_file():
        return True
    meta_path = region_path.with_suffix(".json")
    if meta_path.is_file():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if isinstance(meta, dict) and bool(meta.get("manual")):
                return True
        except (OSError, ValueError):
            pass
    try:
        with Image.open(region_path) as im:
            src_tag = str(im.info.get("regions_source", "")).strip().lower()
            manual_tag = str(im.info.get("manual", "")).strip().lower()
            comment_tag = str(im.info.get("Comment", "")).strip().lower()
            return (
                src_tag == "manual"
                or manual_tag in ("1", "true", "yes")
                or comment_tag == "manual"
            )
    except OSError:
        return False


def save_region_png(labels: np.ndarray, out_path: Path, manual: bool = False) -> None:
    """Save a region label array as canonical RGBA PNG with source metadata."""
    pnginfo = PngImagePlugin.PngInfo()
    pnginfo.add_text("regions_source", "manual" if manual else "auto")
    Image.fromarray(labels_to_rgba(labels), "RGBA").save(out_path, pnginfo=pnginfo)


def load_head_offsets(rig_path: Optional[Path]) -> Dict[str, int]:
    """Load per-frame headOffset dy values from rig.json when available."""
    offsets: Dict[str, int] = {}
    if rig_path is None or not rig_path.is_file():
        return offsets
    try:
        rig = json.loads(rig_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return offsets
    rig_base = rig.get("base") if isinstance(rig, dict) else None
    if not isinstance(rig_base, dict):
        return offsets
    for base_def in rig_base.values():
        if not isinstance(base_def, dict):
            continue
        frames = base_def.get("frames") or []
        head_offsets = base_def.get("headOffset") or []
        for idx, frame_name in enumerate(frames):
            fname = str(frame_name)
            dy = 0
            if idx < len(head_offsets) and isinstance(head_offsets[idx], list) and len(head_offsets[idx]) >= 2:
                dy = int(head_offsets[idx][1])
            if fname not in offsets or dy != 0:
                offsets[fname] = dy
    return offsets


def load_anchor(base_dir: Path, frame_name: str) -> Optional[Tuple[float, float]]:
    anchor_path = base_dir / f"{frame_name}.anchor.json"
    if not anchor_path.is_file():
        return None
    try:
        raw = json.loads(anchor_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if (
        isinstance(raw, dict)
        and isinstance(raw.get("x"), (int, float))
        and not isinstance(raw.get("x"), bool)
        and isinstance(raw.get("y"), (int, float))
        and not isinstance(raw.get("y"), bool)
    ):
        return (float(raw["x"]), float(raw["y"]))
    return None


def generate_all_regions(
    base_dir: Path,
    out_dir: Optional[Path] = None,
    rig_path: Optional[Path] = None,
    force: bool = False,
) -> Dict[str, Any]:
    """Generate <frame>.regions.png for every base frame in base_dir, keeping manual overrides."""
    target_dir = out_dir if out_dir is not None else base_dir
    target_dir.mkdir(parents=True, exist_ok=True)
    head_offsets = load_head_offsets(rig_path)

    generated: List[str] = []
    skipped_manual: List[str] = []
    paths: Dict[str, Path] = {}

    for base_path in discover_base_frames(base_dir):
        frame_name = base_path.stem
        out_path = target_dir / f"{frame_name}.regions.png"
        paths[frame_name] = out_path

        if not force and is_manual_region_override(out_path):
            skipped_manual.append(frame_name)
            continue

        with Image.open(base_path) as im:
            base_arr = np.array(im.convert("RGBA"))

        head_dy = head_offsets.get(frame_name, 1 if frame_name == "idle-1" else 0)
        anchor = load_anchor(base_dir, frame_name)
        labels = classify_base_regions(base_arr, head_dy=head_dy, anchor=anchor)
        save_region_png(labels, out_path, manual=False)
        generated.append(frame_name)

    return {
        "generated": generated,
        "skipped_manual": skipped_manual,
        "paths": paths,
    }


def build_review_sheet(
    pairs: list[Tuple[str, Image.Image, np.ndarray]],
    scale: int = 8,
) -> Image.Image:
    """Build an 8x review image showing source, 55% overlay, and solid region map."""
    w = max((img.width for _, img, _ in pairs), default=87)
    h = max((img.height for _, img, _ in pairs), default=130)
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
        fw, fh = comp_img.size
        fsw, fsh = fw * scale, fh * scale

        # 1. Original
        orig_big = comp_img.resize((fsw, fsh), Image.NEAREST)
        sheet.alpha_composite(orig_big, (pad, img_y))

        # 2. 55% Overlay
        reg_rgba = labels_to_rgba(labels)
        reg_img = Image.fromarray(reg_rgba, "RGBA")
        reg_overlay = reg_rgba.copy()
        reg_overlay[reg_overlay[..., 3] > 0, 3] = 145
        overlay_comp = comp_img.copy()
        overlay_comp.alpha_composite(Image.fromarray(reg_overlay, "RGBA"))
        sheet.alpha_composite(overlay_comp.resize((fsw, fsh), Image.NEAREST), (pad + sw + pad, img_y))

        # 3. Pure region labels
        sheet.alpha_composite(reg_img.resize((fsw, fsh), Image.NEAREST), (pad + 2 * (sw + pad), img_y))

    return sheet


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Generate physics region maps for every puppet base frame.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--rig", type=Path, default=DEFAULT_RIG)
    parser.add_argument("--review", type=Path, default=DEFAULT_REVIEW)
    parser.add_argument("--no-review", action="store_true", help="Skip generating review sheet PNG")
    parser.add_argument("--force", action="store_true", help="Overwrite manual region overrides")
    args = parser.parse_args(argv)

    base_dir = args.source / "puppet" / "base"
    result = generate_all_regions(
        base_dir=base_dir,
        out_dir=args.out_dir,
        rig_path=args.rig,
        force=args.force,
    )
    print(
        f"Generated {len(result['generated'])} region maps, "
        f"kept {len(result['skipped_manual'])} manual overrides -> {args.out_dir}"
    )

    if not args.no_review and result["paths"]:
        args.review.parent.mkdir(parents=True, exist_ok=True)
        review_pairs = []
        for frame_name, reg_path in result["paths"].items():
            base_path = base_dir / f"{frame_name}.png"
            with Image.open(base_path) as bim, Image.open(reg_path) as rim:
                base_img = bim.convert("RGBA")
                reg_arr = np.array(rim.convert("RGBA"))
            labels = np.zeros(reg_arr.shape[:2], dtype=np.uint8)
            opaque = reg_arr[..., 3] >= 128
            labels[opaque] = REGION_IDS["body"]
            for rid, (cr, cg, cb, _ca) in REGION_COLORS.items():
                if rid == 0:
                    continue
                m = opaque & (reg_arr[..., 0] == cr) & (reg_arr[..., 1] == cg) & (reg_arr[..., 2] == cb)
                labels[m] = rid
            review_pairs.append((frame_name, base_img, labels))
        sheet = build_review_sheet(review_pairs, scale=8)
        sheet.save(args.review)
        print(f"Saved 8x region review -> {args.review.resolve()}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
