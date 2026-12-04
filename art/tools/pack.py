#!/usr/bin/env python3
"""Pack restored neon-cat sprite frames into AtlasJson sprite sheets and previews.

Reads per-frame PNGs (<anim>-<n>.png and <anim>@<tag>-<n>.png) from a read-only
source directory (default: G:/hz/codes/agy-mascot/art/source), aligns animations
consistently, reduces per-frame palettes over max_colors (default 48) in output
only, applies fallback mappings for not-yet-drawn base poses (automatically
overridden whenever real frames appear; tagged variants are only emitted when
real frames exist), applies optional timing.json per-frame durations, maps
art/tools/pet-zones.json into big.json's petZones, writes AtlasJson + PNG sheets
to the output directory, and optionally renders review-a6.png & review-zones.png.

Usage:
    python art/tools/pack.py
    python art/tools/pack.py --source G:/hz/codes/agy-mascot/art/source \
        --out app/src/renderer/sprites/neon \
        --preview art/source/review-a6.png \
        --zones-preview art/source/review-zones.png
"""

from __future__ import annotations

import argparse
import json
import math
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE_DIR = Path("G:/hz/codes/agy-mascot/art/source")
DEFAULT_OUT_DIR = REPO_ROOT / "app" / "src" / "renderer" / "sprites" / "neon"
DEFAULT_FALLBACKS_PATH = Path(__file__).resolve().with_name("pack-fallbacks.json")
DEFAULT_ZONES_PATH = Path(__file__).resolve().with_name("pet-zones.json")
DEFAULT_PUPPET_JSON_DIR = REPO_ROOT / "art" / "puppet"
DEFAULT_PREVIEW_PATH = REPO_ROOT / "art" / "source" / "review-a6.png"
DEFAULT_ZONES_PREVIEW_PATH = REPO_ROOT / "art" / "source" / "review-zones.png"

# Matches both untagged (<anim>-<n>.png) and tagged (<anim>@<tag>-<n>.png)
FRAME_FILENAME_RE = re.compile(r"^([a-z_]+(?:@[a-z0-9_]+)?)-(\d+)\.png$")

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

VALID_PET_ZONES = frozenset(
    {
        "head_l",
        "head_m",
        "head_r",
        "ear",
        "face",
        "chin",
        "belly",
        "tail",
        "body",
    }
)

# Poses that hover off the ground and preserve their original canvas lift height
FLOATING_ANIMS = frozenset({"dragged"})

# Canonical region map RGB colors (kept in sync with make_regions.py and pixelfx/regions.ts)
REGION_BY_RGB: Dict[Tuple[int, int, int], int] = {
    (110, 118, 138): 1,  # body
    (80, 165, 255): 2,   # hair_l
    (255, 110, 210): 3,  # hair_r
    (255, 175, 55): 4,   # tail
    (80, 240, 150): 5,   # ahoge
    (250, 230, 80): 6,   # skirt
    (160, 120, 255): 7,  # ear_l
    (80, 235, 235): 8,   # ear_r
}


def decode_region_image(img: Image.Image) -> List[int]:
    """Decode an RGBA region PNG into row-major RegionId integers (0..8)."""
    rgba = img.convert("RGBA")
    return [
        0 if a < 128 else REGION_BY_RGB.get((r, g, b), 1)
        for r, g, b, a in rgba.getdata()
    ]


def encode_region_rle(labels: Sequence[int]) -> str:
    """Run-length encode region labels as 'label:count,...'."""
    if not labels:
        return ""
    parts: List[str] = []
    cur = int(labels[0])
    cnt = 1
    for raw in labels[1:]:
        val = int(raw)
        if val == cur:
            cnt += 1
        else:
            parts.append(f"{cur}:{cnt}")
            cur = val
            cnt = 1
    parts.append(f"{cur}:{cnt}")
    return ",".join(parts)


def decode_region_rle(rle: str) -> List[int]:
    """Decode an RLE string produced by encode_region_rle back into RegionId ints."""
    if not rle:
        return []
    out: List[int] = []
    for token in rle.split(","):
        if ":" in token:
            label_s, count_s = token.split(":", 1)
            out.extend([int(label_s)] * int(count_s))
        else:
            out.append(int(token))
    return out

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


def split_anim_key(anim_key: str) -> Tuple[str, Optional[str]]:
    if "@" in anim_key:
        base, tag = anim_key.split("@", 1)
        return base, tag
    return anim_key, None


def _variant_sort_key(anim_key: str) -> Tuple[int, Union[int, str], str]:
    _base, tag = split_anim_key(anim_key)
    if tag is None:
        return (0, 0, "")
    if tag.isdigit():
        return (1, int(tag), tag)
    return (2, tag, tag)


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


def load_pet_zones(path: Optional[Path]) -> Dict[str, List[Dict[str, Any]]]:
    out: Dict[str, List[Dict[str, Any]]] = {"big": [], "mini": []}
    if path is None or not path.exists():
        return out
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, list):
        out["big"] = _normalize_zone_list(raw)
        return out
    if isinstance(raw, dict):
        for role in ("big", "mini"):
            entries = raw.get(role)
            if isinstance(entries, list):
                out[role] = _normalize_zone_list(entries)
    return out


def _normalize_zone_list(entries: Sequence[Any]) -> List[Dict[str, Any]]:
    result: List[Dict[str, Any]] = []
    for item in entries:
        if not isinstance(item, dict):
            continue
        zone = str(item.get("zone", ""))
        if zone not in VALID_PET_ZONES:
            raise ValueError(f"Invalid pet zone name: {zone!r}")
        x = int(item["x"])
        y = int(item["y"])
        w = int(item["w"])
        h = int(item["h"])
        if w <= 0 or h <= 0:
            raise ValueError(f"Pet zone {zone!r} must have positive w/h, got {w}x{h}")
        result.append({"zone": zone, "x": x, "y": y, "w": w, "h": h})
    return result


def _parse_timing_value(val: Any, key: str) -> Union[int, List[int]]:
    if isinstance(val, int) and not isinstance(val, bool) and val > 0:
        return val
    if isinstance(val, list) and len(val) > 0 and all(
        isinstance(v, int) and not isinstance(v, bool) and v > 0 for v in val
    ):
        return list(val)
    raise ValueError(f"Invalid timing value for {key!r}: {val!r}")


def load_timing_overrides(
    source_dir: Path, role: str
) -> Dict[str, Union[int, List[int]]]:
    """Load optional timing.json from <source>/timing.json and <source>/<role>/timing.json.

    Supports both flat `{ "<anim or anim@tag>": [ms, ...] }` and role-keyed
    `{ "big": { ... }, "mini": { ... } }` formats. Role-specific timing.json
    takes precedence over root timing.json.
    """
    overrides: Dict[str, Union[int, List[int]]] = {}

    root_timing = source_dir / "timing.json"
    if root_timing.is_file():
        raw = json.loads(root_timing.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            for k, v in raw.items():
                if k in ("big", "mini") and isinstance(v, dict):
                    continue
                overrides[str(k)] = _parse_timing_value(v, str(k))
            role_block = raw.get(role)
            if isinstance(role_block, dict):
                for k, v in role_block.items():
                    overrides[str(k)] = _parse_timing_value(v, str(k))

    role_timing = source_dir / role / "timing.json"
    if role_timing.is_file():
        raw = json.loads(role_timing.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            for k, v in raw.items():
                overrides[str(k)] = _parse_timing_value(v, str(k))

    return overrides


def discover_role_frames(role_dir: Path) -> Dict[str, List[Tuple[int, Path]]]:
    """Scan role_dir for files strictly matching <anim>-<n>.png or <anim>@<tag>-<n>.png."""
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
        rarest = min(active.keys(), key=lambda c: (active[c], c))
        rarest_count = active.pop(rarest)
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


def _ordered_anim_keys(
    role: str, real_keys: Sequence[str]
) -> List[str]:
    """Return ordered list of anim keys: each required base anim followed by its real tagged variants."""
    required = ROLE_ANIMS[role]
    tagged_by_base: Dict[str, List[str]] = {b: [] for b in required}
    for k in real_keys:
        base, tag = split_anim_key(k)
        if tag is not None and base in tagged_by_base:
            tagged_by_base[base].append(k)

    ordered: List[str] = []
    for base in required:
        ordered.append(base)
        for vk in sorted(tagged_by_base[base], key=_variant_sort_key):
            ordered.append(vk)
    return ordered


def load_puppet_inputs(
    source_dir: Path,
    puppet_json_dir: Optional[Path],
    max_colors: int = 48,
    regions_dir: Optional[Path] = None,
) -> Optional[Dict[str, Any]]:
    """Load puppet rig.json, anims.json, base PNGs, optional region PNGs, and part PNGs.

    Returns None (meaning omit `puppet` field from big.json) if any required input is missing:
      - <puppet_json_dir>/rig.json
      - <puppet_json_dir>/anims.json
      - <source_dir>/puppet/base/ (and every base frame referenced by rig.base.*.frames)
      - <source_dir>/puppet/parts/ directory
    """
    if puppet_json_dir is None:
        return None
    rig_path = puppet_json_dir / "rig.json"
    anims_path = puppet_json_dir / "anims.json"
    puppet_src_dir = source_dir / "puppet"
    base_dir = puppet_src_dir / "base"
    parts_dir = puppet_src_dir / "parts"

    if (
        not rig_path.is_file()
        or not anims_path.is_file()
        or not base_dir.is_dir()
        or not parts_dir.is_dir()
    ):
        return None

    rig = json.loads(rig_path.read_text(encoding="utf-8"))
    anims = json.loads(anims_path.read_text(encoding="utf-8"))
    if not isinstance(rig, dict) or not isinstance(anims, dict):
        return None

    # Load all base frames referenced in rig.base (allowing sizes different from rig.canvas + optional <frame>.anchor.json / <frame>.regions.png)
    base_records: Dict[str, FrameRecord] = {}
    base_anchors: Dict[str, Tuple[float, float]] = {}
    base_regions: Dict[str, Tuple[int, int, str]] = {}
    rig_base = rig.get("base", {})
    if not isinstance(rig_base, dict) or not rig_base:
        return None
    for base_name, base_def in rig_base.items():
        frames = base_def.get("frames", []) if isinstance(base_def, dict) else []
        if not frames:
            return None
        for frame_name in frames:
            fname = str(frame_name)
            fpath = base_dir / f"{fname}.png"
            if not fpath.is_file():
                return None
            if fname not in base_records:
                with Image.open(fpath) as im:
                    rec = analyze_frame(
                        f"base/{fname}", 0, im, max_colors=max_colors
                    )
                    base_records[fname] = rec
                anchor_path = base_dir / f"{fname}.anchor.json"
                if anchor_path.is_file():
                    raw_anchor = json.loads(anchor_path.read_text(encoding="utf-8"))
                    if (
                        not isinstance(raw_anchor, dict)
                        or not isinstance(raw_anchor.get("x"), (int, float))
                        or isinstance(raw_anchor.get("x"), bool)
                        or not isinstance(raw_anchor.get("y"), (int, float))
                        or isinstance(raw_anchor.get("y"), bool)
                    ):
                        raise ValueError(
                            f"Invalid anchor JSON in {anchor_path}: expected numeric 'x' and 'y'"
                        )
                    base_anchors[fname] = (float(raw_anchor["x"]), float(raw_anchor["y"]))

                region_path: Optional[Path] = None
                if regions_dir is not None and (regions_dir / f"{fname}.regions.png").is_file():
                    region_path = regions_dir / f"{fname}.regions.png"
                elif (base_dir / f"{fname}.regions.png").is_file():
                    region_path = base_dir / f"{fname}.regions.png"
                if region_path is not None:
                    with Image.open(region_path) as rim:
                        if rim.size != (rec.canvas_w, rec.canvas_h):
                            raise ValueError(
                                f"Region map {region_path} size {rim.size} does not match base frame size {(rec.canvas_w, rec.canvas_h)}"
                            )
                        cropped_reg = rim.convert("RGBA").crop(rec.bbox)
                        labels = decode_region_image(cropped_reg)
                        base_regions[fname] = (
                            cropped_reg.width,
                            cropped_reg.height,
                            encode_region_rle(labels),
                        )

    # Load all part PNGs under parts/<slot>/<name>.png
    part_records: Dict[str, FrameRecord] = {}
    for slot_dir in sorted(parts_dir.iterdir()):
        if not slot_dir.is_dir():
            continue
        slot_name = slot_dir.name
        for pfile in sorted(slot_dir.glob("*.png")):
            if not pfile.is_file():
                continue
            part_key = f"{slot_name}/{pfile.stem}"
            with Image.open(pfile) as im:
                part_records[part_key] = analyze_frame(
                    f"part/{part_key}", 0, im, max_colors=max_colors
                )

    return {
        "rig": rig,
        "anims": anims,
        "base_records": base_records,
        "base_anchors": base_anchors,
        "base_regions": base_regions,
        "part_records": part_records,
    }


def pack_role(
    role: str,
    role_dir: Path,
    fallbacks: Dict[str, str],
    max_colors: int = 48,
    padding: int = 1,
    dragged_bob_dy: int = 1,
    timing_overrides: Optional[Dict[str, Union[int, List[int]]]] = None,
    pet_zones: Optional[Sequence[Dict[str, Any]]] = None,
    puppet_inputs: Optional[Dict[str, Any]] = None,
) -> Tuple[Image.Image, Dict[str, Any], Dict[str, Any]]:
    """Pack one character role ('big' or 'mini') into (atlas_png, atlas_json, summary)."""
    required_anims = ROLE_ANIMS[role]
    required_set = set(required_anims)
    discovered = discover_role_frames(role_dir)

    if "idle" not in discovered or not discovered["idle"]:
        raise FileNotFoundError(
            f"Missing required reference animation 'idle' in {role_dir}"
        )

    # Load and analyze all real base & tagged animations whose base is in required_anims
    real_records: Dict[str, List[FrameRecord]] = {}
    for anim_key, files in discovered.items():
        base, _tag = split_anim_key(anim_key)
        if base not in required_set:
            continue
        recs: List[FrameRecord] = []
        for idx, path in files:
            with Image.open(path) as im:
                recs.append(analyze_frame(anim_key, idx, im, max_colors=max_colors))
        c_sizes = {(r.canvas_w, r.canvas_h) for r in recs}
        if len(c_sizes) > 1:
            raise ValueError(
                f"{role}/{anim_key} frames have mismatched canvas sizes: {sorted(c_sizes)}"
            )
        real_records[anim_key] = recs

    # Reference metrics from idle
    idle_recs = real_records["idle"]
    idle_cx = idle_recs[0].mean_x
    idle_ground = max(r.bbox[3] - 1 for r in idle_recs)
    idle_bottom_pad = (idle_recs[0].canvas_h - 1) - idle_ground

    # Compute per-animation alignment offsets (dx, dy) in idle's canvas coordinate system
    anim_offsets: Dict[str, Tuple[int, int]] = {}
    for anim_key, recs in real_records.items():
        base, _tag = split_anim_key(anim_key)
        anim_cx = recs[0].mean_x
        anim_dx = int(round(idle_cx - anim_cx))
        if base in FLOATING_ANIMS:
            implied_ground = (recs[0].canvas_h - 1) - idle_bottom_pad
            anim_dy = idle_ground - implied_ground
        else:
            anim_ground = max(r.bbox[3] - 1 for r in recs)
            anim_dy = idle_ground - anim_ground
        anim_offsets[anim_key] = (anim_dx, anim_dy)

    # Build raw placed frames (before global shift to non-negative nativeSize)
    raw_placed: Dict[str, List[PlacedFrame]] = {}
    for anim_key, recs in real_records.items():
        adx, ady = anim_offsets[anim_key]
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
        # Single-frame untagged dragged: synthesize 2nd frame pointing to same packed rect, oy shifted by 1px
        if anim_key == "dragged" and len(recs) == 1:
            base_pf = placed_list[0]
            placed_list.append(
                PlacedFrame(
                    key="dragged_1",
                    crop_key=base_pf.crop_key,
                    image=base_pf.image,
                    ox=base_pf.ox,
                    oy=base_pf.oy + dragged_bob_dy,
                    w=base_pf.w,
                    h=base_pf.h,
                )
            )
        raw_placed[anim_key] = placed_list

    # Compute unified nativeSize and baseline covering all placed frames (plus puppet base/parts if any)
    all_ox0 = [pf.ox for lst in raw_placed.values() for pf in lst]
    all_ox1 = [pf.ox + pf.w for lst in raw_placed.values() for pf in lst]
    all_oy0 = [pf.oy for lst in raw_placed.values() for pf in lst]
    all_oy1 = [pf.oy + pf.h for lst in raw_placed.values() for pf in lst]

    idle_adx, idle_ady = anim_offsets["idle"]
    puppet_base_raw: Dict[str, Tuple[FrameRecord, int, int]] = {}
    puppet_part_raw: Dict[str, Tuple[FrameRecord, Optional[Tuple[int, int]]]] = {}
    if puppet_inputs is not None:
        base_anchors = puppet_inputs.get("base_anchors", {})
        rig_canvas = puppet_inputs["rig"].get("canvas", {})
        rig_cw = int(rig_canvas.get("w", idle_recs[0].canvas_w)) if isinstance(rig_canvas, dict) else idle_recs[0].canvas_w
        rig_ch = int(rig_canvas.get("h", idle_recs[0].canvas_h)) if isinstance(rig_canvas, dict) else idle_recs[0].canvas_h

        for fname, rec in puppet_inputs["base_records"].items():
            if fname in base_anchors:
                ax, ay = base_anchors[fname]
                frame_dx = int(round(idle_cx - ax))
                frame_dy = int(round(idle_ground - ay))
                raw_x = rec.bbox[0] + frame_dx
                raw_y = rec.bbox[1] + frame_dy
                expand_native = False
            else:
                raw_x = rec.bbox[0] + idle_adx
                raw_y = rec.bbox[1] + idle_ady
                expand_native = (rec.canvas_w == rig_cw and rec.canvas_h == rig_ch)
            puppet_base_raw[fname] = (rec, raw_x, raw_y)
            if expand_native:
                all_ox0.append(raw_x)
                all_ox1.append(raw_x + rec.image.width)
                all_oy0.append(raw_y)
                all_oy1.append(raw_y + rec.image.height)

        rig_parts = puppet_inputs["rig"].get("parts", {})
        for part_key, rec in puppet_inputs["part_records"].items():
            part_meta = rig_parts.get(part_key) if isinstance(rig_parts, dict) else None
            if isinstance(part_meta, dict) and isinstance(part_meta.get("anchor"), list) and len(part_meta["anchor"]) >= 2:
                ax = int(part_meta["anchor"][0]) + rec.bbox[0] + idle_adx
                ay = int(part_meta["anchor"][1]) + rec.bbox[1] + idle_ady
                puppet_part_raw[part_key] = (rec, (ax, ay))
                all_ox0.append(ax)
                all_ox1.append(ax + rec.image.width)
                all_oy0.append(ay)
                all_oy1.append(ay + rec.image.height)
            else:
                puppet_part_raw[part_key] = (rec, None)

    min_x = min(all_ox0)
    max_x = max(all_ox1)
    min_y = min(all_oy0)
    max_y = max(all_oy1)

    shift_x = -min_x
    shift_y = -min_y

    native_w = max_x - min_x
    baseline = idle_ground + shift_y
    native_h = max(max_y + shift_y, baseline + 1)

    ordered_keys = _ordered_anim_keys(role, list(raw_placed.keys()))

    # Pack unique cropped frame images onto one RGBA sprite sheet
    unique_crops: Dict[str, Image.Image] = {}
    for anim_key in ordered_keys:
        if anim_key not in raw_placed:
            continue
        for pf in raw_placed[anim_key]:
            if pf.crop_key not in unique_crops:
                unique_crops[pf.crop_key] = pf.image

    if puppet_inputs is not None:
        for fname in sorted(puppet_base_raw.keys()):
            rec, _rx, _ry = puppet_base_raw[fname]
            unique_crops[f"base/{fname}"] = rec.image
        for part_key in sorted(puppet_part_raw.keys()):
            rec, _pos = puppet_part_raw[part_key]
            unique_crops[f"part/{part_key}"] = rec.image

    sheet_img, rect_map = shelf_pack(unique_crops, padding=padding)

    # Build AtlasJson frames & anims
    frames_json: Dict[str, Dict[str, int]] = {}
    real_anim_frame_keys: Dict[str, List[str]] = {}
    for anim_key in ordered_keys:
        if anim_key not in raw_placed:
            continue
        keys: List[str] = []
        for pf in raw_placed[anim_key]:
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
        real_anim_frame_keys[anim_key] = keys

    if puppet_inputs is not None:
        for fname in sorted(puppet_base_raw.keys()):
            _rec, rx, ry = puppet_base_raw[fname]
            fk = f"base/{fname}"
            x, y, w, h = rect_map[fk]
            frames_json[fk] = {
                "x": x,
                "y": y,
                "w": w,
                "h": h,
                "ox": rx + shift_x,
                "oy": ry + shift_y,
            }
        for part_key in sorted(puppet_part_raw.keys()):
            fk = f"part/{part_key}"
            x, y, w, h = rect_map[fk]
            frames_json[fk] = {
                "x": x,
                "y": y,
                "w": w,
                "h": h,
            }

    timing_map = timing_overrides or {}
    anims_json: Dict[str, Dict[str, Any]] = {}
    used_fallbacks: Dict[str, str] = {}
    tagged_anims: List[str] = []

    for anim_key in ordered_keys:
        base, tag = split_anim_key(anim_key)
        spec = ANIM_SPECS[role][base]
        if anim_key in real_anim_frame_keys:
            frame_keys = list(real_anim_frame_keys[anim_key])
            if tag is not None:
                tagged_anims.append(anim_key)
        else:
            # Only untagged base animations use pack-fallbacks.json
            if tag is not None:
                continue
            fb_target = fallbacks.get(anim_key)
            if not fb_target or fb_target not in real_anim_frame_keys:
                raise ValueError(
                    f"{role}/{anim_key} has no real frames and fallback '{fb_target}' is unavailable"
                )
            frame_keys = list(real_anim_frame_keys[fb_target])
            used_fallbacks[anim_key] = fb_target

        ms_val: Any = timing_map.get(anim_key, spec["ms"])
        entry: Dict[str, Any] = {
            "frames": frame_keys,
            "ms": ms_val,
            "loop": spec["loop"],
        }
        if "next" in spec:
            entry["next"] = spec["next"]
        anims_json[anim_key] = entry

    atlas_json: Dict[str, Any] = {
        "image": f"{role}.png",
        "nativeSize": {"w": native_w, "h": native_h},
        "baseline": baseline,
        "frames": frames_json,
        "anims": anims_json,
    }

    # Shift petZones from idle-0.png original canvas coordinates into atlas nativeSize canvas
    idle_shift_x = anim_offsets["idle"][0] + shift_x
    idle_shift_y = anim_offsets["idle"][1] + shift_y
    shifted_zones: List[Dict[str, Any]] = []
    if pet_zones:
        for z in pet_zones:
            shifted_zones.append(
                {
                    "zone": z["zone"],
                    "x": int(z["x"]) + idle_shift_x,
                    "y": int(z["y"]) + idle_shift_y,
                    "w": int(z["w"]),
                    "h": int(z["h"]),
                }
            )
        atlas_json["petZones"] = shifted_zones

    # Merge puppet rig + anims with shifted anchors when puppet inputs are complete
    puppet_anim_names: List[str] = []
    regions_json: Dict[str, Dict[str, Any]] = {}
    if puppet_inputs is not None:
        base_regions = puppet_inputs.get("base_regions", {})
        for fname in sorted(puppet_base_raw.keys()):
            if fname in base_regions:
                _rec, rx, ry = puppet_base_raw[fname]
                rw, rh, rle = base_regions[fname]
                regions_json[f"base/{fname}"] = {
                    "w": rw,
                    "h": rh,
                    "ox": rx + shift_x,
                    "oy": ry + shift_y,
                    "rle": rle,
                }
        if regions_json:
            atlas_json["regions"] = regions_json

        rig_in = puppet_inputs["rig"]
        shifted_parts: Dict[str, Any] = {}
        raw_parts = rig_in.get("parts", {})
        if isinstance(raw_parts, dict):
            for part_key, part_meta in raw_parts.items():
                meta_copy = dict(part_meta) if isinstance(part_meta, dict) else {}
                if isinstance(meta_copy.get("anchor"), list) and len(meta_copy["anchor"]) >= 2:
                    bx0 = puppet_part_raw[part_key][0].bbox[0] if part_key in puppet_part_raw else 0
                    by0 = puppet_part_raw[part_key][0].bbox[1] if part_key in puppet_part_raw else 0
                    meta_copy["anchor"] = [
                        int(meta_copy["anchor"][0]) + bx0 + idle_shift_x,
                        int(meta_copy["anchor"][1]) + by0 + idle_shift_y,
                    ]
                shifted_parts[part_key] = meta_copy

        existing_pad = rig_in.get("pad") if isinstance(rig_in.get("pad"), dict) else {}
        pad_l = max(0, int(existing_pad.get("l", 0)))
        pad_t = max(0, int(existing_pad.get("t", 0)))
        pad_r = max(0, int(existing_pad.get("r", 0)))
        pad_b = max(0, int(existing_pad.get("b", 0)))
        for fname, (rec, rx, ry) in puppet_base_raw.items():
            ox = rx + shift_x
            oy = ry + shift_y
            pad_l = max(pad_l, -ox)
            pad_t = max(pad_t, -oy)
            pad_r = max(pad_r, (ox + rec.image.width) - native_w)
            pad_b = max(pad_b, (oy + rec.image.height) - native_h)
        for part_key, (rec, pos) in puppet_part_raw.items():
            if pos is not None:
                px = pos[0] + shift_x
                py = pos[1] + shift_y
                pad_l = max(pad_l, -px)
                pad_t = max(pad_t, -py)
                pad_r = max(pad_r, (px + rec.image.width) - native_w)
                pad_b = max(pad_b, (py + rec.image.height) - native_h)

        rig_out = dict(rig_in)
        rig_out["parts"] = shifted_parts
        rig_out["pad"] = {"l": pad_l, "t": pad_t, "r": pad_r, "b": pad_b}
        atlas_json["puppet"] = {
            "rig": rig_out,
            "anims": puppet_inputs["anims"],
        }
        puppet_anim_names = sorted(puppet_inputs["anims"].keys())

    quantized_frames = [
        f"{r.anim}-{r.index} ({r.original_colors}->{r.packed_colors})"
        for recs in real_records.values()
        for r in recs
        if r.original_colors > max_colors
    ]

    summary: Dict[str, Any] = {
        "role": role,
        "nativeSize": {"w": native_w, "h": native_h},
        "baseline": baseline,
        "sheetSize": {"w": sheet_img.width, "h": sheet_img.height},
        "uniqueCrops": len(unique_crops),
        "frameEntries": len(frames_json),
        "realAnims": sorted(real_anim_frame_keys.keys()),
        "taggedAnims": tagged_anims,
        "puppetAnims": puppet_anim_names,
        "regionFrames": sorted(regions_json.keys()),
        "usedFallbacks": used_fallbacks,
        "timingOverrides": sorted(k for k in timing_map if k in anims_json),
        "petZones": shifted_zones,
        "animOffsets": {
            anim: {"dx": dx + shift_x, "dy": dy + shift_y}
            for anim, (dx, dy) in anim_offsets.items()
        },
        "idleCenterX": round(idle_cx + shift_x, 2),
        "quantizedFrames": quantized_frames,
    }
    return sheet_img, atlas_json, summary


def render_frame_on_canvas(
    sheet: Image.Image, atlas: Dict[str, Any], frame_key: str
) -> Image.Image:
    ns = atlas["nativeSize"]
    canvas = Image.new("RGBA", (int(ns["w"]), int(ns["h"])), (0, 0, 0, 0))
    f = atlas["frames"][frame_key]
    crop = sheet.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"]))
    canvas.paste(crop, (f.get("ox", 0), f.get("oy", 0)), crop)
    return canvas


def build_preview_sheet(
    packed: Sequence[Tuple[str, Image.Image, Dict[str, Any], Dict[str, Any]]],
    out_path: Path,
    scale: int = 8,
) -> None:
    """Render review-a6.png: 1 row per anim (including variants), 8x nearest-neighbor, dark & light + baseline."""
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

    rows: List[Tuple[str, Image.Image, Dict[str, Any], Dict[str, Any], str, List[str], Optional[str]]] = []
    for role, sheet, atlas, summary in packed:
        anims = atlas["anims"]
        fb_map = summary["usedFallbacks"]
        for anim_name, anim_def in anims.items():
            fb = fb_map.get(anim_name)
            rows.append((role, sheet, atlas, summary, anim_name, list(anim_def["frames"]), fb))

    row_metrics = []
    total_w = 0
    total_h = pad
    for role, sheet, atlas, summary, anim_name, frame_keys, fb in rows:
        ns = atlas["nativeSize"]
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
                draw.line(
                    [(cx + center_line_x_rel, cell_top), (cx + center_line_x_rel, cell_top + ch - 1)],
                    fill=ccol,
                    width=1,
                )
                native_frame = render_frame_on_canvas(sheet, atlas, fk)
                scaled = native_frame.resize((cw, ch), Image.Resampling.NEAREST)
                canvas.alpha_composite(scaled, (cx, cell_top))
                draw.line([(cx, base_line_y), (cx + cw - 1, base_line_y)], fill=bcol, width=2)

        y_cursor += row_h + pad

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_path, optimize=True)


def build_zones_preview(
    sheet: Image.Image,
    atlas: Dict[str, Any],
    out_path: Path,
    scale: int = 8,
) -> None:
    """Render review-zones.png: big/idle-0 at 8x with semi-transparent petZones overlay on dark & light."""
    zones = atlas.get("petZones") or []
    ns = atlas["nativeSize"]
    cw = int(ns["w"]) * scale
    ch = int(ns["h"]) * scale

    outer_bg = (18, 16, 28, 255)
    header_bg = (42, 37, 64, 255)
    dark_bg = (30, 27, 46, 255)
    light_bg = (242, 239, 247, 255)

    zone_palette = {
        "ear": ((255, 110, 220, 110), (255, 80, 210, 255)),
        "chin": ((80, 255, 180, 110), (40, 235, 150, 255)),
        "face": ((255, 210, 60, 96), (255, 190, 0, 255)),
        "head_l": ((60, 190, 255, 84), (0, 220, 255, 255)),
        "head_m": ((100, 150, 255, 84), (80, 140, 255, 255)),
        "head_r": ((150, 120, 255, 84), (150, 110, 255, 255)),
        "belly": ((255, 140, 60, 105), (255, 120, 30, 255)),
        "tail": ((255, 70, 150, 105), (255, 40, 130, 255)),
        "body": ((120, 240, 140, 80), (60, 220, 100, 255)),
    }

    try:
        font = ImageFont.truetype("consola.ttf", 22)
        small_font = ImageFont.truetype("consola.ttf", 18)
    except OSError:
        font = ImageFont.load_default()
        small_font = font

    pad = 20
    gap = 28
    header_h = 42
    legend_cols = 4
    legend_row_h = 30
    legend_rows = max(1, math.ceil((len(zones) + 1) / legend_cols))
    legend_h = legend_rows * legend_row_h + 10

    total_w = pad * 2 + cw * 2 + gap
    total_h = pad * 2 + header_h + legend_h + ch
    canvas = Image.new("RGBA", (total_w, total_h), outer_bg)
    draw = ImageDraw.Draw(canvas, "RGBA")

    title = f"big / idle_0 petZones preview ({scale}x)  native={ns['w']}x{ns['h']}  baseline={atlas['baseline']}"
    draw.rectangle([pad, pad, total_w - pad, pad + header_h - 6], fill=header_bg)
    draw.text((pad + 12, pad + 6), title, fill=(245, 240, 255, 255), font=font)

    # Legend grid
    col_w = max(260, (total_w - pad * 2 - 16) // legend_cols)
    for i, z in enumerate(zones):
        row = i // legend_cols
        col = i % legend_cols
        lx = pad + 8 + col * col_w
        ly = pad + header_h + row * legend_row_h
        zname = z["zone"]
        fill_c, border_c = zone_palette.get(zname, ((180, 180, 255, 90), (220, 220, 255, 255)))
        draw.rectangle([lx, ly + 4, lx + 20, ly + 24], fill=fill_c, outline=border_c, width=2)
        text = f"{zname}: ({z['x']},{z['y']} {z['w']}x{z['h']})"
        draw.text((lx + 28, ly + 3), text, fill=(235, 230, 248, 255), font=small_font)
    fb_idx = len(zones)
    fb_x = pad + 8 + (fb_idx % legend_cols) * col_w
    fb_y = pad + header_h + (fb_idx // legend_cols) * legend_row_h
    draw.text((fb_x, fb_y + 3), "body: default fallback", fill=(185, 178, 210, 255), font=small_font)

    idle_frame = render_frame_on_canvas(sheet, atlas, atlas["anims"]["idle"]["frames"][0])
    scaled_idle = idle_frame.resize((cw, ch), Image.Resampling.NEAREST)

    cell_top = pad + header_h + legend_h
    for idx, bg in enumerate((dark_bg, light_bg)):
        cx = pad + idx * (cw + gap)
        draw.rectangle([cx, cell_top, cx + cw - 1, cell_top + ch - 1], fill=bg)
        canvas.alpha_composite(scaled_idle, (cx, cell_top))

        overlay = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        odraw = ImageDraw.Draw(overlay, "RGBA")
        # Draw lower-priority zones first so higher-priority rects (e.g. ear over head_l/r) stay visible on top
        for z in reversed(zones):
            zname = z["zone"]
            fill_c, border_c = zone_palette.get(zname, ((180, 180, 255, 90), (220, 220, 255, 255)))
            rx0 = int(z["x"]) * scale
            ry0 = int(z["y"]) * scale
            rx1 = (int(z["x"]) + int(z["w"])) * scale - 1
            ry1 = (int(z["y"]) + int(z["h"])) * scale - 1
            odraw.rectangle([rx0, ry0, rx1, ry1], fill=fill_c, outline=border_c, width=3)
            # Label pill at top-left of zone
            label_txt = f"{zname}"
            pill_w = max(44, len(label_txt) * 11 + 12)
            odraw.rectangle([rx0 + 3, ry0 + 3, rx0 + pill_w, ry0 + 25], fill=(18, 16, 28, 210))
            odraw.text((rx0 + 8, ry0 + 4), label_txt, fill=border_c, font=small_font)
        canvas.alpha_composite(overlay, (cx, cell_top))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(out_path, optimize=True)


def pack_all(
    source_dir: Path,
    out_dir: Path,
    fallbacks_path: Path = DEFAULT_FALLBACKS_PATH,
    zones_path: Optional[Path] = DEFAULT_ZONES_PATH,
    puppet_json_dir: Optional[Path] = DEFAULT_PUPPET_JSON_DIR,
    regions_dir: Optional[Path] = None,
    preview_path: Optional[Path] = DEFAULT_PREVIEW_PATH,
    zones_preview_path: Optional[Path] = DEFAULT_ZONES_PREVIEW_PATH,
    max_colors: int = 48,
    padding: int = 1,
    preview_scale: int = 8,
) -> Dict[str, Dict[str, Any]]:
    fallbacks = load_fallbacks(fallbacks_path)
    zones_by_role = load_pet_zones(zones_path)
    big_puppet_inputs = load_puppet_inputs(
        source_dir=source_dir,
        puppet_json_dir=puppet_json_dir,
        max_colors=max_colors,
        regions_dir=regions_dir,
    )
    out_dir.mkdir(parents=True, exist_ok=True)

    packed_results: List[Tuple[str, Image.Image, Dict[str, Any], Dict[str, Any]]] = []
    summaries: Dict[str, Dict[str, Any]] = {}

    for role in ("big", "mini"):
        timing_overrides = load_timing_overrides(source_dir, role)
        sheet_img, atlas_json, summary = pack_role(
            role=role,
            role_dir=source_dir / role,
            fallbacks=fallbacks[role],
            max_colors=max_colors,
            padding=padding,
            timing_overrides=timing_overrides,
            pet_zones=zones_by_role.get(role) or None,
            puppet_inputs=big_puppet_inputs if role == "big" else None,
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

    if zones_preview_path is not None:
        for role, sheet_img, atlas_json, _summary in packed_results:
            if role == "big" and atlas_json.get("petZones"):
                build_zones_preview(sheet_img, atlas_json, zones_preview_path, scale=preview_scale)
                break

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
        "--zones",
        type=Path,
        default=DEFAULT_ZONES_PATH,
        help=f"Pet zones rectangle config JSON (default: {DEFAULT_ZONES_PATH})",
    )
    parser.add_argument(
        "--puppet-json-dir",
        type=Path,
        default=DEFAULT_PUPPET_JSON_DIR,
        help=f"Directory containing puppet rig.json and anims.json (default: {DEFAULT_PUPPET_JSON_DIR})",
    )
    parser.add_argument(
        "--regions-dir",
        type=Path,
        default=None,
        help="Optional override directory containing <frame>.regions.png files",
    )
    parser.add_argument(
        "--preview",
        type=Path,
        default=DEFAULT_PREVIEW_PATH,
        help=f"Preview sheet output path (default: {DEFAULT_PREVIEW_PATH})",
    )
    parser.add_argument(
        "--zones-preview",
        type=Path,
        default=DEFAULT_ZONES_PREVIEW_PATH,
        help=f"Pet zones overlay preview output path (default: {DEFAULT_ZONES_PREVIEW_PATH})",
    )
    parser.add_argument(
        "--no-preview",
        action="store_true",
        help="Skip generating review preview PNGs",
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
        help="Upscale factor for review preview PNGs (default: 8)",
    )
    args = parser.parse_args(argv)

    preview_path = None if args.no_preview else args.preview
    zones_preview_path = None if args.no_preview else args.zones_preview
    summaries = pack_all(
        source_dir=args.source,
        out_dir=args.out,
        fallbacks_path=args.fallbacks,
        zones_path=args.zones,
        puppet_json_dir=args.puppet_json_dir,
        regions_dir=args.regions_dir,
        preview_path=preview_path,
        zones_preview_path=zones_preview_path,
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
        if s["taggedAnims"]:
            print(f"       variants: {', '.join(s['taggedAnims'])}")
        if s["puppetAnims"]:
            print(f"       puppet: {', '.join(s['puppetAnims'])}")
        if s.get("regionFrames"):
            print(f"       regions: {len(s['regionFrames'])} frames")
        if s["usedFallbacks"]:
            fb_str = ", ".join(f"{k}->{v}" for k, v in s["usedFallbacks"].items())
            print(f"       fallbacks: {fb_str}")
        if s["timingOverrides"]:
            print(f"       timing.json overrides: {', '.join(s['timingOverrides'])}")
        if s["petZones"]:
            z_str = ", ".join(
                f"{z['zone']}=({z['x']},{z['y']} {z['w']}x{z['h']})" for z in s["petZones"]
            )
            print(f"       petZones: {z_str}")
        if s["quantizedFrames"]:
            print(f"       quantized: {', '.join(s['quantizedFrames'])}")
    if preview_path is not None:
        print(f"[pack] preview: {preview_path}")
    if zones_preview_path is not None and zones_preview_path.exists():
        print(f"[pack] zones preview: {zones_preview_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
