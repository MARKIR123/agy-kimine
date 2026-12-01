#!/usr/bin/env python3
"""Pack restored neon-cat sprite frames into AtlasJson sprite sheets and preview.

Reads per-frame PNGs (<anim>-<n>.png) from a read-only source directory
(default: G:/hz/codes/agy-mascot/art/source), aligns animations consistently,
reduces per-frame palettes over max_colors (default 48) in output only,
applies fallback mappings for not-yet-drawn poses (automatically overridden
whenever real frames appear), writes AtlasJson + PNG sheets to the output
directory, and optionally renders an 8x dark+light alignment preview sheet.

Usage:
    python art/tools/pack.py
    python art/tools/pack.py --source G:/hz/codes/agy-mascot/art/source \
        --out app/src/renderer/sprites/neon \
        --preview art/source/review-a6.png
"""

from __future__ import annotations

import argparse
import json
import math
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE_DIR = Path("G:/hz/codes/agy-mascot/art/source")
DEFAULT_OUT_DIR = REPO_ROOT / "app" / "src" / "renderer" / "sprites" / "neon"
DEFAULT_FALLBACKS_PATH = Path(__file__).resolve().with_name("pack-fallbacks.json")
DEFAULT_PREVIEW_PATH = REPO_ROOT / "art" / "source" / "review-a6.png"

FRAME_FILENAME_RE = re.compile(r"^([a-z_]+)-(\d+)\.png$")

BIG_CAT_ANIMS: Tuple[str, ...] = (
    "idle",
    "doze",
    "pet_enjoy",
    "pet_annoyed",
    "hiss",
    "sulk",
    "wave_oh",
    "cheer",
    "shocked",
    "cry",
    "listen",
    "think",
    "dragged",
)

MINI_CAT_ANIMS: Tuple[str, ...] = (
    "walk",
    "work",
    "think",
    "wait",
    "shocked",
    "run_report",
    "leave",
    "idle",
)

ROLE_ANIMS: Dict[str, Tuple[str, ...]] = {
    "big": BIG_CAT_ANIMS,
    "mini": MINI_CAT_ANIMS,
}

# Poses that hover off the ground and preserve their original canvas lift height
FLOATING_ANIMS = frozenset({"dragged"})

# Animation timing & playback rules matching Task 8, design spec, and sam_hybrid.py
ANIM_SPECS: Dict[str, Dict[str, Dict[str, object]]] = {
    "big": {
        "idle": {"ms": 650, "loop": True},
        "doze": {"ms": 900, "loop": True},
        "pet_enjoy": {"ms": 320, "loop": True},
        "pet_annoyed": {"ms": 220, "loop": True},
        "hiss": {"ms": 180, "loop": False, "next": "sulk"},
        "sulk": {"ms": 500, "loop": True},
        "wave_oh": {"ms": 200, "loop": True},
        "cheer": {"ms": 220, "loop": True},
        "shocked": {"ms": 120, "loop": True},
        "cry": {"ms": 220, "loop": True},
        "listen": {"ms": 650, "loop": True},
        "think": {"ms": 500, "loop": True},
        "dragged": {"ms": 140, "loop": True},
    },
    "mini": {
        "walk": {"ms": 200, "loop": True},
        "work": {"ms": 320, "loop": True},
        "think": {"ms": 450, "loop": True},
        "wait": {"ms": 240, "loop": True},
        "shocked": {"ms": 160, "loop": True},
        "run_report": {"ms": 160, "loop": True},
        "leave": {"ms": 300, "loop": False},
        "idle": {"ms": 650, "loop": True},
    },
}


@dataclass
class FrameRecord:
    anim: str
    index: int
    key: str
    image: Image.Image  # Tight-cropped RGBA image (quantized, binary alpha)
    canvas_w: int
    canvas_h: int
    bbox: Tuple[int, int, int, int]  # (x0, y0, x1, y1) inside original frame canvas
    mean_x: float
    original_colors: int
    packed_colors: int


@dataclass
class PlacedFrame:
    key: str
    crop_key: str  # Key of the underlying packed image (shared for bobbing copies)
    image: Image.Image
    ox: int
    oy: int
    w: int
    h: int


def load_fallbacks(path: Path) -> Dict[str, Dict[str, str]]:
    if not path.exists():
        return {"big": {}, "mini": {}}
    raw = json.loads(path.read_text(encoding="utf-8"))
    out: Dict[str, Dict[str, str]] = {"big": {}, "mini": {}}
    for role in ("big", "mini"):
        mapping = raw.get(role, {})
        if isinstance(mapping, dict):
            out[role] = {str(k): str(v) for k, v in mapping.items()}
    return out


def discover_role_frames(role_dir: Path) -> Dict[str, List[Tuple[int, Path]]]:
    """Scan role_dir for files strictly matching <anim>-<n>.png (non-recursive)."""
    discovered: Dict[str, List[Tuple[int, Path]]] = {}
    if not role_dir.is_dir():
        return discovered
    for entry in sorted(role_dir.iterdir()):
        if not entry.is_file():
            continue
        m = FRAME_FILENAME_RE.match(entry.name)
        if not m:
            continue
        anim = m.group(1)
        idx = int(m.group(2))
        discovered.setdefault(anim, []).append((idx, entry))
    for anim in discovered:
        discovered[anim].sort(key=lambda item: item[0])
    return discovered


def reduce_frame_colors(
    img: Image.Image, max_colors: int = 48
) -> Tuple[Image.Image, int, int]:
    """Ensure binary alpha and merge rarest colors into nearest RGB color until <= max_colors.

    Never modifies the input image in-place. Returns (new_img, orig_color_count, new_color_count).
    """
    rgba = img.convert("RGBA").copy()
    w, h = rgba.size
    px = rgba.load()

    counts: Counter[Tuple[int, int, int]] = Counter()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a >= 128:
                if a != 255:
                    px[x, y] = (r, g, b, 255)
                counts[(r, g, b)] += 1
            elif a != 0 or r != 0 or g != 0 or b != 0:
                px[x, y] = (0, 0, 0, 0)

    orig_count = len(counts)
    if orig_count <= max_colors or max_colors <= 0:
        return rgba, orig_count, orig_count

    remap: Dict[Tuple[int, int, int], Tuple[int, int, int]] = {}
    active = dict(counts)

    while len(active) > max_colors:
        # Pick rarest color (deterministic tie-break by RGB)
        rarest = min(active.keys(), key=lambda c: (active[c], c))
        rarest_count = active.pop(rarest)
        # Find nearest remaining color by squared RGB distance (tie-break: higher count, then RGB)
        r0, g0, b0 = rarest
        nearest = min(
            active.keys(),
            key=lambda c: (
                (c[0] - r0) ** 2 + (c[1] - g0) ** 2 + (c[2] - b0) ** 2,
                -active[c],
                c,
            ),
        )
        active[nearest] += rarest_count
        remap[rarest] = nearest
        for src_c, dst_c in list(remap.items()):
            if dst_c == rarest:
                remap[src_c] = nearest

    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 255:
                rgb = (r, g, b)
                if rgb in remap:
                    nr, ng, nb = remap[rgb]
                    px[x, y] = (nr, ng, nb, 255)

    return rgba, orig_count, len(active)


def analyze_frame(
    anim: str, index: int, img: Image.Image, max_colors: int = 48
) -> FrameRecord:
    clean, orig_colors, packed_colors = reduce_frame_colors(img, max_colors=max_colors)
    w, h = clean.size
    px = clean.load()

    x0, y0, x1, y1 = w, h, 0, 0
    sum_x = 0
    opaque_n = 0
    for y in range(h):
        for x in range(w):
            if px[x, y][3] == 255:
                if x < x0:
                    x0 = x
                if x + 1 > x1:
                    x1 = x + 1
                if y < y0:
                    y0 = y
                if y + 1 > y1:
                    y1 = y + 1
                sum_x += x
                opaque_n += 1

    if opaque_n == 0:
        raise ValueError(f"Frame {anim}-{index} has no opaque pixels")

    crop = clean.crop((x0, y0, x1, y1))
    return FrameRecord(
        anim=anim,
        index=index,
        key=f"{anim}_{index}",
        image=crop,
        canvas_w=w,
        canvas_h=h,
        bbox=(x0, y0, x1, y1),
        mean_x=sum_x / opaque_n,
        original_colors=orig_colors,
        packed_colors=packed_colors,
    )


def shelf_pack(
    crops: Dict[str, Image.Image], padding: int = 1
) -> Tuple[Image.Image, Dict[str, Tuple[int, int, int, int]]]:
    """Deterministic shelf packer returning (atlas_img, {crop_key: (x, y, w, h)})."""
    if not crops:
        raise ValueError("No crops to pack")

    items = sorted(
        crops.items(),
        key=lambda kv: (-kv[1].height, -kv[1].width, kv[0]),
    )
    total_area = sum((im.width + padding) * (im.height + padding) for _, im in items)
    max_w = max(im.width for _, im in items)
    target_w = max(max_w + padding * 2, int(math.ceil(math.sqrt(total_area * 1.15))))
    # Snap target width up to a clean multiple of 16
    target_w = ((target_w + 15) // 16) * 16

    placements: Dict[str, Tuple[int, int, int, int]] = {}
    cur_x = padding
    cur_y = padding
    shelf_h = 0
    used_w = 0

    for key, im in items:
        w, h = im.size
        if cur_x > padding and cur_x + w + padding > target_w:
            cur_y += shelf_h + padding
            cur_x = padding
            shelf_h = 0
        placements[key] = (cur_x, cur_y, w, h)
        cur_x += w + padding
        if cur_x > used_w:
            used_w = cur_x
        if h > shelf_h:
            shelf_h = h

    sheet_w = max(1, used_w)
    sheet_h = max(1, cur_y + shelf_h + padding)
    sheet = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
    for key, (x, y, _w, _h) in placements.items():
        sheet.paste(crops[key], (x, y))
    return sheet, placements


def pack_role(
    role: str,
    role_dir: Path,
    fallbacks: Dict[str, str],
    max_colors: int = 48,
    padding: int = 1,
    dragged_bob_dy: int = 1,
) -> Tuple[Image.Image, Dict[str, object], Dict[str, object]]:
    """Pack one character role ('big' or 'mini') into (atlas_png, atlas_json, summary)."""
    required_anims = ROLE_ANIMS[role]
    discovered = discover_role_frames(role_dir)

    if "idle" not in discovered or not discovered["idle"]:
        raise FileNotFoundError(
            f"Missing required reference animation 'idle' in {role_dir}"
        )

    # Load and analyze only real animations needed for this role
    real_records: Dict[str, List[FrameRecord]] = {}
    for anim, files in discovered.items():
        if anim not in required_anims:
            continue
        recs: List[FrameRecord] = []
        for idx, path in files:
            with Image.open(path) as im:
                recs.append(analyze_frame(anim, idx, im, max_colors=max_colors))
        # All frames in one animation share a canvas so intra-anim offsets stay exact
        c_sizes = {(r.canvas_w, r.canvas_h) for r in recs}
        if len(c_sizes) > 1:
            raise ValueError(
                f"{role}/{anim} frames have mismatched canvas sizes: {sorted(c_sizes)}"
            )
        real_records[anim] = recs

    # Reference metrics from idle
    idle_recs = real_records["idle"]
    idle_cx = idle_recs[0].mean_x
    idle_ground = max(r.bbox[3] - 1 for r in idle_recs)
    idle_bottom_pad = (idle_recs[0].canvas_h - 1) - idle_ground

    # Compute per-animation alignment offsets (dx, dy) in idle's canvas coordinate system
    anim_offsets: Dict[str, Tuple[int, int]] = {}
    for anim, recs in real_records.items():
        anim_cx = recs[0].mean_x
        anim_dx = int(round(idle_cx - anim_cx))
        if anim in FLOATING_ANIMS:
            # Preserve original lift above ground inside this animation's canvas
            implied_ground = (recs[0].canvas_h - 1) - idle_bottom_pad
            anim_dy = idle_ground - implied_ground
        else:
            anim_ground = max(r.bbox[3] - 1 for r in recs)
            anim_dy = idle_ground - anim_ground
        anim_offsets[anim] = (anim_dx, anim_dy)

    # Build raw placed frames (before global shift to non-negative nativeSize)
    raw_placed: Dict[str, List[PlacedFrame]] = {}
    for anim, recs in real_records.items():
        adx, ady = anim_offsets[anim]
        placed_list: List[PlacedFrame] = []
        for r in recs:
            ox = r.bbox[0] + adx
            oy = r.bbox[1] + ady
            placed_list.append(
                PlacedFrame(
                    key=r.key,
                    crop_key=r.key,
                    image=r.image,
                    ox=ox,
                    oy=oy,
                    w=r.image.width,
                    h=r.image.height,
                )
            )
        # Single-frame dragged: synthesize 2nd frame pointing to same packed rect, oy shifted by 1px
        if anim == "dragged" and len(recs) == 1:
            base = placed_list[0]
            placed_list.append(
                PlacedFrame(
                    key="dragged_1",
                    crop_key=base.crop_key,
                    image=base.image,
                    ox=base.ox,
                    oy=base.oy + dragged_bob_dy,
                    w=base.w,
                    h=base.h,
                )
            )
        raw_placed[anim] = placed_list

    # Compute unified nativeSize and baseline covering all placed frames
    min_x = min(pf.ox for lst in raw_placed.values() for pf in lst)
    max_x = max(pf.ox + pf.w for lst in raw_placed.values() for pf in lst)
    min_y = min(pf.oy for lst in raw_placed.values() for pf in lst)
    max_y = max(pf.oy + pf.h for lst in raw_placed.values() for pf in lst)

    shift_x = -min_x
    shift_y = -min_y

    native_w = max_x - min_x
    baseline = idle_ground + shift_y
    native_h = max(max_y + shift_y, baseline + 1)

    # Pack unique cropped frame images onto one RGBA sprite sheet
    unique_crops: Dict[str, Image.Image] = {}
    for anim in required_anims:
        if anim not in raw_placed:
            continue
        for pf in raw_placed[anim]:
            if pf.crop_key not in unique_crops:
                unique_crops[pf.crop_key] = pf.image

    sheet_img, rect_map = shelf_pack(unique_crops, padding=padding)

    # Build AtlasJson frames & anims
    frames_json: Dict[str, Dict[str, int]] = {}
    real_anim_frame_keys: Dict[str, List[str]] = {}
    for anim in required_anims:
        if anim not in raw_placed:
            continue
        keys: List[str] = []
        for pf in raw_placed[anim]:
            x, y, w, h = rect_map[pf.crop_key]
            frames_json[pf.key] = {
                "x": x,
                "y": y,
                "w": w,
                "h": h,
                "ox": pf.ox + shift_x,
                "oy": pf.oy + shift_y,
            }
            keys.append(pf.key)
        real_anim_frame_keys[anim] = keys

    anims_json: Dict[str, Dict[str, object]] = {}
    used_fallbacks: Dict[str, str] = {}
    for anim in required_anims:
        spec = ANIM_SPECS[role][anim]
        if anim in real_anim_frame_keys:
            frame_keys = list(real_anim_frame_keys[anim])
        else:
            fb_target = fallbacks.get(anim)
            if not fb_target or fb_target not in real_anim_frame_keys:
                raise ValueError(
                    f"{role}/{anim} has no real frames and fallback '{fb_target}' is unavailable"
                )
            frame_keys = list(real_anim_frame_keys[fb_target])
            used_fallbacks[anim] = fb_target

        entry: Dict[str, object] = {
            "frames": frame_keys,
            "ms": spec["ms"],
            "loop": spec["loop"],
        }
        if "next" in spec:
            entry["next"] = spec["next"]
        anims_json[anim] = entry

    atlas_json: Dict[str, object] = {
        "image": f"{role}.png",
        "nativeSize": {"w": native_w, "h": native_h},
        "baseline": baseline,
        "frames": frames_json,
        "anims": anims_json,
    }

    quantized_frames = [
        f"{r.anim}-{r.index} ({r.original_colors}->{r.packed_colors})"
        for recs in real_records.values()
        for r in recs
        if r.original_colors > max_colors
    ]

    summary: Dict[str, object] = {
        "role": role,
        "nativeSize": {"w": native_w, "h": native_h},
        "baseline": baseline,
        "sheetSize": {"w": sheet_img.width, "h": sheet_img.height},
        "uniqueCrops": len(unique_crops),
        "frameEntries": len(frames_json),
        "realAnims": sorted(real_anim_frame_keys.keys()),
        "usedFallbacks": used_fallbacks,
        "animOffsets": {
            anim: {"dx": dx + shift_x, "dy": dy + shift_y}
            for anim, (dx, dy) in anim_offsets.items()
        },
        "idleCenterX": round(idle_cx + shift_x, 2),
        "quantizedFrames": quantized_frames,
    }
    return sheet_img, atlas_json, summary


def render_frame_on_canvas(
    sheet: Image.Image, atlas: Dict[str, object], frame_key: str
) -> Image.Image:
    ns = atlas["nativeSize"]
    assert isinstance(ns, dict)
    canvas = Image.new("RGBA", (int(ns["w"]), int(ns["h"])), (0, 0, 0, 0))
    frames = atlas["frames"]
    assert isinstance(frames, dict)
    f = frames[frame_key]
    crop = sheet.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"]))
    canvas.paste(crop, (f.get("ox", 0), f.get("oy", 0)), crop)
    return canvas


def build_preview_sheet(
    packed: Sequence[Tuple[str, Image.Image, Dict[str, object], Dict[str, object]]],
    out_path: Path,
    scale: int = 8,
) -> None:
    """Render review-a6.png: 1 row per anim, 8x nearest-neighbor, dark & light groups + baseline."""
    dark_bg = (30, 27, 46, 255)
    light_bg = (242, 239, 247, 255)
    outer_bg = (18, 16, 28, 255)
    header_bg = (42, 37, 64, 255)
    baseline_dark = (0, 235, 255, 255)
    baseline_light = (210, 30, 140, 255)
    center_dark = (255, 210, 80, 140)
    center_light = (120, 70, 210, 140)
    border_dark = (74, 66, 110, 255)
    border_light = (196, 188, 214, 255)

    try:
        font = ImageFont.truetype("consola.ttf", 22)
    except OSError:
        font = ImageFont.load_default()

    pad = 16
    cell_gap = 10
    group_gap = 28
    header_h = 34

    rows: List[Tuple[str, Image.Image, Dict[str, object], Dict[str, object], str, List[str], Optional[str]]] = []
    for role, sheet, atlas, summary in packed:
        anims = atlas["anims"]
        assert isinstance(anims, dict)
        fb_map = summary["usedFallbacks"]
        assert isinstance(fb_map, dict)
        for anim_name in ROLE_ANIMS[role]:
            anim_def = anims[anim_name]
            fb = fb_map.get(anim_name)
            rows.append((role, sheet, atlas, summary, anim_name, list(anim_def["frames"]), fb))

    row_metrics = []
    total_w = 0
    total_h = pad
    for role, sheet, atlas, summary, anim_name, frame_keys, fb in rows:
        ns = atlas["nativeSize"]
        assert isinstance(ns, dict)
        cw = int(ns["w"]) * scale
        ch = int(ns["h"]) * scale
        n = len(frame_keys)
        group_w = n * cw + max(0, n - 1) * cell_gap
        row_w = pad * 2 + group_w * 2 + group_gap
        row_h = header_h + ch + pad
        row_metrics.append((cw, ch, group_w, row_w, row_h))
        total_w = max(total_w, row_w)
        total_h += row_h + pad

    canvas = Image.new("RGBA", (max(total_w, 800), total_h), outer_bg)
    draw = ImageDraw.Draw(canvas, "RGBA")

    y_cursor = pad
    for (role, sheet, atlas, summary, anim_name, frame_keys, fb), (cw, ch, group_w, _row_w, row_h) in zip(
        rows, row_metrics
    ):
        baseline = int(atlas["baseline"])
        idle_cx = float(summary["idleCenterX"])
        anim_def = atlas["anims"][anim_name]
        ms_val = anim_def["ms"]
        loop_tag = "loop" if anim_def["loop"] else f"once->{anim_def.get('next', 'stop')}"
        status_tag = f"FALLBACK->{fb}" if fb else "REAL"
        ns = atlas["nativeSize"]
        label = (
            f"{role} / {anim_name}  [{status_tag}]  "
            f"frames={len(frame_keys)}  ms={ms_val}  {loop_tag}  "
            f"native={ns['w']}x{ns['h']}  baseline={baseline}"
        )

        # Header strip
        draw.rectangle([pad, y_cursor, canvas.width - pad, y_cursor + header_h - 4], fill=header_bg)
        draw.text((pad + 10, y_cursor + 5), label, fill=(245, 240, 255, 255), font=font)

        cell_top = y_cursor + header_h
        base_line_y = cell_top + (baseline + 1) * scale - 1
        center_line_x_rel = int(round((idle_cx + 0.5) * scale))

        for group_idx, (bg, bcol, ccol, bdr) in enumerate(
            (
                (dark_bg, baseline_dark, center_dark, border_dark),
                (light_bg, baseline_light, center_light, border_light),
            )
        ):
            gx = pad + group_idx * (group_w + group_gap)
            for i, fk in enumerate(frame_keys):
                cx = gx + i * (cw + cell_gap)
                draw.rectangle([cx, cell_top, cx + cw - 1, cell_top + ch - 1], fill=bg, outline=bdr)
                # Subtle center guide
                draw.line(
                    [(cx + center_line_x_rel, cell_top), (cx + center_line_x_rel, cell_top + ch - 1)],
                    fill=ccol,
                    width=1,
                )
                # Render sprite frame at native size and upscale with nearest-neighbor
                native_frame = render_frame_on_canvas(sheet, atlas, fk)
                scaled = native_frame.resize((cw, ch), Image.Resampling.NEAREST)
                canvas.alpha_composite(scaled, (cx, cell_top))
                # Draw baseline line across the cell (below feet row)
                draw.line([(cx, base_line_y), (cx + cw - 1, base_line_y)], fill=bcol, width=2)

        y_cursor += row_h + pad

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_path, optimize=True)


def pack_all(
    source_dir: Path,
    out_dir: Path,
    fallbacks_path: Path = DEFAULT_FALLBACKS_PATH,
    preview_path: Optional[Path] = DEFAULT_PREVIEW_PATH,
    max_colors: int = 48,
    padding: int = 1,
    preview_scale: int = 8,
) -> Dict[str, Dict[str, object]]:
    fallbacks = load_fallbacks(fallbacks_path)
    out_dir.mkdir(parents=True, exist_ok=True)

    packed_results: List[Tuple[str, Image.Image, Dict[str, object], Dict[str, object]]] = []
    summaries: Dict[str, Dict[str, object]] = {}

    for role in ("big", "mini"):
        sheet_img, atlas_json, summary = pack_role(
            role=role,
            role_dir=source_dir / role,
            fallbacks=fallbacks[role],
            max_colors=max_colors,
            padding=padding,
        )
        png_path = out_dir / f"{role}.png"
        json_path = out_dir / f"{role}.json"
        sheet_img.save(png_path, optimize=True)
        json_path.write_text(
            json.dumps(atlas_json, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        packed_results.append((role, sheet_img, atlas_json, summary))
        summaries[role] = summary

    if preview_path is not None:
        build_preview_sheet(packed_results, preview_path, scale=preview_scale)

    return summaries


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Pack neon-cat sprite frames into AtlasJson PNG/JSON sprite sheets."
    )
    parser.add_argument(
        "--source",
        type=Path,
        default=DEFAULT_SOURCE_DIR,
        help=f"Read-only input directory containing big/ and mini/ (default: {DEFAULT_SOURCE_DIR})",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=DEFAULT_OUT_DIR,
        help=f"Output directory for big/mini PNG+JSON (default: {DEFAULT_OUT_DIR})",
    )
    parser.add_argument(
        "--fallbacks",
        type=Path,
        default=DEFAULT_FALLBACKS_PATH,
        help=f"Fallback animation mapping JSON (default: {DEFAULT_FALLBACKS_PATH})",
    )
    parser.add_argument(
        "--preview",
        type=Path,
        default=DEFAULT_PREVIEW_PATH,
        help=f"Preview sheet output path (default: {DEFAULT_PREVIEW_PATH})",
    )
    parser.add_argument(
        "--no-preview",
        action="store_true",
        help="Skip generating the review preview PNG",
    )
    parser.add_argument(
        "--max-colors",
        type=int,
        default=48,
        help="Max unique opaque RGB colors per frame in packed output (default: 48)",
    )
    parser.add_argument(
        "--padding",
        type=int,
        default=1,
        help="Transparent gutter pixels between packed frames (default: 1)",
    )
    parser.add_argument(
        "--scale",
        type=int,
        default=8,
        help="Upscale factor for review preview PNG (default: 8)",
    )
    args = parser.parse_args(argv)

    preview_path = None if args.no_preview else args.preview
    summaries = pack_all(
        source_dir=args.source,
        out_dir=args.out,
        fallbacks_path=args.fallbacks,
        preview_path=preview_path,
        max_colors=args.max_colors,
        padding=args.padding,
        preview_scale=args.scale,
    )

    for role, s in summaries.items():
        ns = s["nativeSize"]
        ss = s["sheetSize"]
        print(
            f"[pack] {role}: native={ns['w']}x{ns['h']} baseline={s['baseline']} "
            f"sheet={ss['w']}x{ss['h']} crops={s['uniqueCrops']} frames={s['frameEntries']}"
        )
        print(f"       real: {', '.join(s['realAnims'])}")
        if s["usedFallbacks"]:
            fb_str = ", ".join(f"{k}->{v}" for k, v in s["usedFallbacks"].items())
            print(f"       fallbacks: {fb_str}")
        if s["quantizedFrames"]:
            print(f"       quantized: {', '.join(s['quantizedFrames'])}")
    if preview_path is not None:
        print(f"[pack] preview: {preview_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
