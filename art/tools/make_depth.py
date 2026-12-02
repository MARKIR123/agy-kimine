#!/usr/bin/env python3
"""Generate 16-bit grayscale 2.5D pixel height maps for puppet base frames idle-0/1.

Three height-map sources (brighter = closer to viewer, 0 = transparent):
  - Source A (`idle-<n>.depth-a.png`): Three-view geometric reconstruction using
    front view (`idle-0/1` + ears/tail) + aligned side view (`side-1-clean.png` /
    `side-1.png`) + semantic region maps (`idle-<n>.regions.png`).
  - Source B (`idle-<n>.depth-b.png`): AI monocular depth estimation via
    Depth Anything V2 Small (Apache-2.0) on an 8x white-background reference
    image (`px.py prep-ref`), downsampled back to native 87x130 by exact 8x8
    block median and masked strictly to character alpha.
  - Source C (`idle-<n>.depth-c.png` & canonical `idle-<n>.depth.png`):
    Hybrid fusion combining Source A's structurally faithful macro 3D form
    (side-view profile + clean bangs/chin/skirt/tail overhangs) with Source B's
    high-frequency surface relief (hair strands, bow folds, skirt pleats).

Also registers `idle-0.depth.png` and `idle-1.depth.png` in
`art/source/edit/manifest.json` (`who="depth"`) so `art/tools/editor/` can open
the depth maps as an editable grayscale layer with the color sprite as `ref`.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import make_regions  # noqa: E402
from pxlib import prep_reference_image, register_editor_frame  # noqa: E402

DEFAULT_SOURCE = Path("G:/hz/codes/agy-mascot/art/source")
DEFAULT_SIDE_CANDIDATES = (
    REPO_ROOT / "art" / "source" / "model-sheet" / "side-1-clean.png",
    REPO_ROOT / "art" / "source" / "model-sheet" / "side-1.png",
)
DEFAULT_OUT_DIR = REPO_ROOT / "art" / "source" / "puppet" / "base"
DEFAULT_EDITOR_ROOT = REPO_ROOT / "art" / "source"
DEFAULT_MODEL_ID = "depth-anything/Depth-Anything-V2-Small-hf"
DEFAULT_ONNX_REPO = "onnx-community/depth-anything-v2-small"
DEFAULT_ONNX_FILE = "onnx/model.onnx"

# Fixed physical depth range (in native-pixel Z units relative to spine) mapped
# to uint16 [MIN_OPAQUE_U16 .. 65535] so idle-0 and idle-1 share an identical scale.
MIN_OPAQUE_U16 = 4096
MAX_OPAQUE_U16 = 65535

HAIRPIN_COLORS = {
    (118, 178, 248),  # #76b2f8
    (154, 232, 255),  # #9ae8ff
    (246, 216, 122),  # #f6d87a
    (198, 158, 76),   # #c69e4c
}

EYE_COLORS = {
    (110, 28, 66),    # #6e1c42
    (198, 42, 108),   # #c62a6c
    (244, 106, 158),  # #f46a9e
    (152, 86, 28),    # #98561c
    (232, 158, 44),   # #e89e2c
    (255, 218, 96),   # #ffda60
    (253, 250, 255),  # #fdfaff (eye white when inside face y=42..53)
}

BOW_PURPLE_COLORS = {
    (86, 56, 114),
    (142, 86, 184),
    (166, 112, 212),
    (194, 132, 230),
    (216, 134, 224),
    (220, 168, 252),
    (224, 174, 248),
    (247, 178, 251),
    (255, 206, 252),
    (198, 160, 253),
    (246, 216, 122),
    (198, 158, 76),
    (118, 178, 248),
    (154, 232, 255),
}


def save_depth16_png(depth_norm: np.ndarray, opaque: np.ndarray, out_path: Path) -> np.ndarray:
    """Save normalized [0..1] depth map as a 16-bit grayscale PNG (0 = transparent)."""
    u16 = np.zeros(depth_norm.shape, dtype=np.uint16)
    if np.any(opaque):
        clipped = np.clip(depth_norm[opaque], 0.0, 1.0)
        vals = np.round(MIN_OPAQUE_U16 + clipped * (MAX_OPAQUE_U16 - MIN_OPAQUE_U16))
        u16[opaque] = vals.astype(np.uint16)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    h, w = u16.shape
    Image.frombytes("I;16", (w, h), u16.astype("<u2").tobytes()).save(out_path)
    return u16


def load_depth_norm(path: Path) -> Tuple[np.ndarray, np.ndarray]:
    """Load either a 16-bit grayscale depth PNG or an 8-bit edited RGBA depth PNG."""
    im = Image.open(path)
    arr = np.array(im)
    if arr.dtype == np.uint16:
        opaque = arr > 0
        norm = np.zeros(arr.shape[:2], dtype=np.float32)
        if np.any(opaque):
            norm[opaque] = np.clip(
                (arr[opaque].astype(np.float32) - MIN_OPAQUE_U16)
                / float(MAX_OPAQUE_U16 - MIN_OPAQUE_U16),
                0.0,
                1.0,
            )
        return norm, opaque

    rgba = np.array(im.convert("RGBA"), dtype=np.uint8)
    alpha = rgba[..., 3] > 0
    gray = rgba[..., 0].astype(np.float32) / 255.0
    opaque = alpha & (rgba[..., 0] > 0)
    norm = np.where(opaque, gray, 0.0).astype(np.float32)
    return norm, opaque


def decode_regions_png(path: Path) -> np.ndarray:
    """Decode canonical RGB regions PNG into uint8 region IDs."""
    rgba = np.array(Image.open(path).convert("RGBA"), dtype=np.uint8)
    h, w = rgba.shape[:2]
    out = np.zeros((h, w), dtype=np.uint8)
    alpha = rgba[..., 3] >= 128
    r, g, b = rgba[..., 0], rgba[..., 1], rgba[..., 2]
    for rid, col in make_regions.REGION_COLORS.items():
        if rid == 0:
            continue
        match = alpha & (r == col[0]) & (g == col[1]) & (b == col[2])
        out[match] = rid
    out[alpha & (out == 0)] = make_regions.REGION_IDS["body"]
    return out


def compose_idle_frame(
    source_dir: Path,
    frame_idx: int,
    head_dy: int,
    regions_dir: Optional[Path] = None,
) -> Tuple[Image.Image, np.ndarray, np.ndarray]:
    """Compose puppet idle-<frame_idx> (tail + base + ears) and its region labels."""
    base_path = source_dir / "puppet" / "base" / f"idle-{frame_idx}.png"
    ears_path = source_dir / "puppet" / "parts" / "ears" / "up.png"
    tail_path = source_dir / "puppet" / "parts" / "tail" / "rest.png"

    base_img = Image.open(base_path).convert("RGBA")
    ears_img = Image.open(ears_path).convert("RGBA") if ears_path.exists() else None
    tail_img = Image.open(tail_path).convert("RGBA") if tail_path.exists() else None

    comp = Image.new("RGBA", base_img.size, (0, 0, 0, 0))
    if tail_img is not None:
        comp.alpha_composite(tail_img, (55, 96))
    comp.alpha_composite(base_img, (0, 0))
    if ears_img is not None:
        comp.alpha_composite(ears_img, (17, 12 + head_dy))

    base_arr = np.array(base_img, dtype=np.uint8)
    reg_path = (regions_dir / f"idle-{frame_idx}.regions.png") if regions_dir else None
    if reg_path is not None and reg_path.exists():
        base_labels = decode_regions_png(reg_path)
    else:
        base_labels = make_regions.classify_base_regions(base_arr, head_dy=head_dy)

    comp_labels = make_regions.overlay_puppet_part_regions(
        base_labels,
        ears_rgba=np.array(ears_img, dtype=np.uint8) if ears_img is not None else None,
        ears_anchor=(17, 12 + head_dy),
        tail_rgba=np.array(tail_img, dtype=np.uint8) if tail_img is not None else None,
        tail_anchor=(55, 96),
    )
    return comp, np.array(comp, dtype=np.uint8), comp_labels


def _smooth_1d(arr: np.ndarray, radius: int = 2) -> np.ndarray:
    """Simple symmetric triangular 1D smoothing preserving endpoints."""
    if radius <= 0:
        return arr.copy()
    k = np.arange(-radius, radius + 1, dtype=np.float32)
    w = (radius + 1) - np.abs(k)
    w /= w.sum()
    padded = np.pad(arr.astype(np.float32), radius, mode="edge")
    return np.convolve(padded, w, mode="valid").astype(np.float32)


def _masked_gaussian_blur(
    field: np.ndarray,
    mask: np.ndarray,
    sigma: float,
) -> np.ndarray:
    """Separable normalized-convolution Gaussian blur strictly within `mask`."""
    if sigma <= 0.05:
        return field.copy()
    radius = max(1, int(round(sigma * 2.5)))
    xs = np.arange(-radius, radius + 1, dtype=np.float32)
    kernel = np.exp(-0.5 * (xs / sigma) ** 2)
    kernel /= kernel.sum()

    val = np.where(mask, field.astype(np.float32), 0.0)
    wt = mask.astype(np.float32)

    def _conv1d_axis(a: np.ndarray, axis: int) -> np.ndarray:
        pad_width = [(0, 0), (0, 0)]
        pad_width[axis] = (radius, radius)
        ap = np.pad(a, pad_width, mode="constant", constant_values=0.0)
        out = np.zeros_like(a, dtype=np.float32)
        for i, kv in enumerate(kernel):
            if axis == 0:
                out += kv * ap[i : i + a.shape[0], :]
            else:
                out += kv * ap[:, i : i + a.shape[1]]
        return out

    val = _conv1d_axis(_conv1d_axis(val, 1), 0)
    wt = _conv1d_axis(_conv1d_axis(wt, 1), 0)
    out = np.zeros_like(field, dtype=np.float32)
    valid = mask & (wt > 1e-5)
    out[valid] = val[valid] / wt[valid]
    return out


def _extract_side_profile(side_rgba: np.ndarray) -> Tuple[float, np.ndarray, np.ndarray]:
    """Extract per-row front-surface X, core back X, and vertical spine axis from side view.

    Side view (`side-1-clean.png`) faces right per CHARACTER.md: larger X is closer
    to the viewer in the front view.
    """
    h, w = side_rgba.shape[:2]
    alpha = side_rgba[..., 3] > 0

    front_x = np.full(h, np.nan, dtype=np.float32)
    back_x = np.full(h, np.nan, dtype=np.float32)

    for y in range(h):
        xs = np.where(alpha[y])[0]
        if len(xs) > 0:
            front_x[y] = float(xs.max())
            back_x[y] = float(xs.min())

    # Vertical body spine axis: median center of legs/shoes (y=116..128) where no back hair/tail exists
    leg_centers = []
    for y in range(116, min(h, 129)):
        xs = np.where(alpha[y])[0]
        if len(xs) > 0:
            leg_centers.append(0.5 * (float(xs.min()) + float(xs.max())))
    x_spine = float(np.median(leg_centers)) if leg_centers else 53.0

    # Interpolate any missing top/bottom rows
    valid_y = np.where(~np.isnan(front_x))[0]
    if len(valid_y) > 0:
        all_y = np.arange(h, dtype=np.float32)
        front_x = np.interp(all_y, valid_y.astype(np.float32), front_x[valid_y]).astype(np.float32)
        back_x = np.interp(all_y, valid_y.astype(np.float32), back_x[valid_y]).astype(np.float32)
    else:
        front_x[:] = x_spine + 12.0
        back_x[:] = x_spine - 12.0

    front_smooth = _smooth_1d(front_x, radius=2)
    back_smooth = _smooth_1d(back_x, radius=2)
    return x_spine, front_smooth, back_smooth


def build_depth_source_a(
    front_rgba: np.ndarray,
    regions: np.ndarray,
    side_rgba: np.ndarray,
    head_dy: int = 0,
) -> Tuple[np.ndarray, Dict[str, np.ndarray]]:
    """Source A: Three-view geometric height-map reconstruction.

    Combines front-view row spans + semantic regions with side-view front profile
    (`side-1-clean.png`) using elliptical/spherical cross-sections per anatomical part,
    preserving crisp height steps for bangs-over-forehead, chin-over-neck,
    cheek-locks-over-shoulders, skirt-over-thighs, and tail-behind-body.

    Returns:
      depth_norm: float32 array in [0..1] (0 for transparent)
      aux_masks: dict of semantic masks (used by Source C to preserve overhangs)
    """
    h, w = front_rgba.shape[:2]
    opaque = front_rgba[..., 3] > 0
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)

    x_spine, side_front_x, side_back_x = _extract_side_profile(side_rgba)

    # Shifted side-view front apex Z(y) in native pixels relative to vertical spine
    # Account for head_dy breathing shift on upper body (y < 82)
    y_lookup = np.arange(h, dtype=np.int32)
    y_side_idx = np.clip(np.where(y_lookup < 82, y_lookup - head_dy, y_lookup), 0, h - 1)
    z_apex_row = (side_front_x[y_side_idx] - x_spine).astype(np.float32)
    # Clamp back thickness for torso/head so flowing back hair doesn't inflate core cylinder
    core_depth_row = np.clip(side_front_x[y_side_idx] - np.maximum(side_back_x[y_side_idx], x_spine - 18.0), 6.0, 34.0)

    # Material cues on front view
    hair_px = make_regions.color_mask(front_rgba, make_regions.HAIR_COLORS)
    skin_px = make_regions.color_mask(front_rgba, make_regions.SKIN_COLORS)
    white_px = make_regions.color_mask(front_rgba, make_regions.WHITE_COLORS)
    hairpin_px = make_regions.color_mask(front_rgba, HAIRPIN_COLORS) & (xx >= 54) & (xx <= 71) & (yy >= 20 + head_dy) & (yy <= 40 + head_dy)
    eye_px = make_regions.color_mask(front_rgba, EYE_COLORS) & (yy >= 42 + head_dy) & (yy <= 54 + head_dy) & (xx >= 24) & (xx <= 62)
    bow_px = make_regions.color_mask(front_rgba, BOW_PURPLE_COLORS) & (yy >= 65 + head_dy) & (yy <= 82 + head_dy) & (xx >= 32) & (xx <= 55)
    outline_px = (
        opaque
        & (front_rgba[..., 0] == make_regions.OUTLINE_RGB[0])
        & (front_rgba[..., 1] == make_regions.OUTLINE_RGB[1])
        & (front_rgba[..., 2] == make_regions.OUTLINE_RGB[2])
    )

    rid_body = make_regions.REGION_IDS["body"]
    rid_hair_l = make_regions.REGION_IDS["hair_l"]
    rid_hair_r = make_regions.REGION_IDS["hair_r"]
    rid_tail = make_regions.REGION_IDS["tail"]
    rid_ahoge = make_regions.REGION_IDS["ahoge"]
    rid_skirt = make_regions.REGION_IDS["skirt"]
    rid_ear_l = make_regions.REGION_IDS["ear_l"]
    rid_ear_r = make_regions.REGION_IDS["ear_r"]

    # Sub-masks for crisp layer boundaries (prevents smoothing from washing out self-shadows)
    # 0=empty, 1=face/eyes, 2=bangs/crown/buns, 3=ears, 4=ahoge, 5=neck/torso/sleeves,
    # 6=chest_bow, 7=hair_sides, 8=skirt, 9=legs, 10=tail
    layer_id = np.zeros((h, w), dtype=np.uint8)
    z = np.full((h, w), -20.0, dtype=np.float32)

    cx_char = 43.0

    # --- 1. Head sphere (y = 14..60 + head_dy, core body) ---
    head_cy = 41.5 + head_dy
    head_rx = 23.0
    head_ry = 22.0
    # Measure head front protrusion directly from side view eye/cheek band (y=46..55)
    head_front_z = float(np.median(z_apex_row[46 + head_dy : 56 + head_dy]))  # ~15..16 px
    head_rz = max(12.0, min(19.0, head_front_z))
    head_z_base = 1.5

    u_head = (xx - cx_char) / head_rx
    v_head = (yy - head_cy) / head_ry
    sphere_r2 = np.clip(1.0 - u_head * u_head - v_head * v_head, 0.0, 1.0)
    z_head_sphere = head_z_base + head_rz * np.sqrt(sphere_r2)

    # Add gentle anime cheek roundness + tiny nose bridge mound so cheeks catch light cleanly
    cheek_l = np.exp(-0.5 * (((xx - 33.0) / 6.0) ** 2 + ((yy - (53.5 + head_dy)) / 4.5) ** 2))
    cheek_r = np.exp(-0.5 * (((xx - 53.0) / 6.0) ** 2 + ((yy - (53.5 + head_dy)) / 4.5) ** 2))
    nose_mound = np.exp(-0.5 * (((xx - cx_char) / 3.2) ** 2 + ((yy - (51.5 + head_dy)) / 3.4) ** 2))
    # Gently recess forehead directly under bangs so bangs cast crisp 2-4px shadows onto forehead
    forehead_recess = 0.75 * np.exp(-0.5 * (((xx - cx_char) / 14.0) ** 2 + ((yy - (40.0 + head_dy)) / 5.0) ** 2))
    z_face_surface = z_head_sphere + 1.25 * (cheek_l + cheek_r) + 0.75 * nose_mound - forehead_recess

    # Face mask: body pixels in head band that are skin, eyes, or eyelashes/face outline
    in_head_band = (regions == rid_body) & (yy >= 14 + head_dy) & (yy <= 61 + head_dy)
    is_side_bun = in_head_band & ((xx <= 21) | (xx >= 65)) & (yy >= 24 + head_dy) & (yy <= 45 + head_dy)
    is_face = in_head_band & (~is_side_bun) & (
        skin_px
        | eye_px
        | ((yy >= 44 + head_dy) & (yy <= 60 + head_dy) & (xx >= 25) & (xx <= 61) & (~hair_px))
    )
    # Include chin outline at y=58..61 as face
    is_face |= in_head_band & outline_px & (yy >= 45 + head_dy) & (yy <= 61 + head_dy) & (xx >= 27) & (xx <= 59)

    z[is_face] = z_face_surface[is_face]
    layer_id[is_face] = 1

    # --- 2. Forehead bangs, crown hair & star hairpin ---
    # Bangs drape visibly in front of forehead/eyes per side view (side_front_x peaks at y=30..42)
    bangs_front_z = float(np.max(z_apex_row[26 + head_dy : 43 + head_dy]))
    bang_overhang = max(2.6, min(3.5, bangs_front_z - head_front_z + 1.1))

    is_head_hair = in_head_band & (~is_face) & (~is_side_bun)
    # Subtle strand lock modulation across bangs (gives individual hair locks rounded highlight/shade!)
    strand_wave = 0.65 * np.cos((xx - cx_char) * 0.58) * np.exp(-0.5 * ((yy - (36.0 + head_dy)) / 12.0) ** 2)
    # Slightly thicker hair puff over the front bangs & brow ridge, tapering gently toward ears/sides
    front_weight = np.clip(1.0 - ((xx - cx_char) / 25.0) ** 2, 0.30, 1.0)
    bang_ridge = np.exp(-0.5 * ((yy - (35.0 + head_dy)) / 13.0) ** 2)
    z_bangs = z_head_sphere + bang_overhang * (0.58 + 0.42 * front_weight) * (0.68 + 0.32 * bang_ridge) + strand_wave

    # Star hairpin pops cleanly off the right bang (+2.0px beveled diamond relief)
    hp_cx, hp_cy = 62.0, 29.5 + head_dy
    hp_dome = 2.1 * np.clip(1.0 - (np.abs(xx - hp_cx) / 7.5 + np.abs(yy - hp_cy) / 8.5) * 0.65, 0.0, 1.0)
    z_bangs = np.where(hairpin_px, z_bangs + hp_dome, z_bangs)

    z[is_head_hair] = z_bangs[is_head_hair]
    layer_id[is_head_hair] = 2

    # --- 3. Twin spherical side hair buns (y = 24..45, x <= 21 or x >= 65) ---
    bun_z_base = 2.0
    bun_rz = 7.5
    bun_l_r2 = np.clip(1.0 - ((xx - 16.5) / 7.5) ** 2 - ((yy - (34.5 + head_dy)) / 8.5) ** 2, 0.0, 1.0)
    bun_r_r2 = np.clip(1.0 - ((xx - 69.5) / 7.5) ** 2 - ((yy - (34.5 + head_dy)) / 8.5) ** 2, 0.0, 1.0)
    z_bun = bun_z_base + bun_rz * np.sqrt(np.where(xx < cx_char, bun_l_r2, bun_r_r2))
    z[is_side_bun] = z_bun[is_side_bun]
    layer_id[is_side_bun] = 2

    # --- 4. Cat ears (ear_l, ear_r) ---
    is_ears = (regions == rid_ear_l) | (regions == rid_ear_r)
    ear_cx = np.where(regions == rid_ear_l, 25.0, 61.0)
    ear_dx = (xx - ear_cx) / 9.5
    ear_dy = (yy - (19.0 + head_dy)) / 9.0
    ear_dome = np.sqrt(np.clip(1.0 - 0.65 * ear_dx * ear_dx - 0.45 * ear_dy * ear_dy, 0.05, 1.0))
    # Tilted forward slightly toward crown base, concave pink inner ear
    ear_tilt = np.clip((yy - (12.0 + head_dy)) / 14.0, 0.0, 1.0)
    z_ear = 4.0 + 6.5 * ear_dome + 2.5 * ear_tilt
    inner_ear = is_ears & (skin_px | white_px)
    z_ear = np.where(inner_ear, z_ear - 1.9, z_ear)
    z[is_ears] = z_ear[is_ears]
    layer_id[is_ears] = 3

    # --- 5. Ahoge ---
    is_ahoge = regions == rid_ahoge
    # Thin rounded crest above crown center
    z_ahoge = np.zeros_like(z)
    for y in range(h):
        xs = np.where(is_ahoge[y])[0]
        if len(xs) == 0:
            continue
        mid = 0.5 * (xs[0] + xs[-1])
        half = max(1.5, 0.5 * (xs[-1] - xs[0]) + 0.5)
        u = (np.arange(w, dtype=np.float32) - mid) / half
        z_ahoge[y] = 8.5 + 3.2 * np.sqrt(np.clip(1.0 - u * u, 0.0, 1.0))
    z[is_ahoge] = z_ahoge[is_ahoge]
    layer_id[is_ahoge] = 4

    # --- 6. Neck, upper torso, sleeves & hands (body in y = 60..103) ---
    in_torso_band = (regions == rid_body) & (yy > 61 + head_dy) & (yy <= 104)
    # Also handle neck pixels right under chin at y=60..64
    is_neck = (regions == rid_body) & (yy >= 60 + head_dy) & (yy <= 65 + head_dy) & (xx >= 35) & (xx <= 51) & (~is_face)

    # Elliptic torso cylinder anchored to side-view profile z_apex_row(y)
    z_torso = np.zeros_like(z)
    for y in range(60, 105):
        row_mask = in_torso_band[y] | is_neck[y]
        if not np.any(row_mask):
            continue
        # Inner torso width ~ x=30..56 (shoulders/chest), sleeves extend wider
        torso_half = 13.5 if y < 68 + head_dy else 12.5
        apex = float(z_apex_row[y])
        # Keep neck recessed beneath chin for crisp chin shadow!
        if y <= 64 + head_dy:
            apex = min(apex, 7.5)
        rz_row = max(5.5, min(14.0, 0.55 * float(core_depth_row[y])))
        z_center = apex - rz_row
        u = np.clip((np.arange(w, dtype=np.float32) - cx_char) / torso_half, -1.0, 1.0)
        z_torso[y] = z_center + rz_row * np.sqrt(np.clip(1.0 - u * u, 0.0, 1.0))

    # Wide angled sleeves + hands on outer sides (x < 33 or x > 53 in y=64..98)
    is_sleeve_l = in_torso_band & (xx <= 33) & (yy >= 64 + head_dy) & (yy <= 98)
    is_sleeve_r = in_torso_band & (xx >= 53) & (yy >= 64 + head_dy) & (yy <= 98)
    z_sleeve = np.zeros_like(z)
    for is_sl, side_sign in ((is_sleeve_l, -1.0), (is_sleeve_r, 1.0)):
        for y in range(64, 99):
            xs = np.where(is_sl[y])[0]
            if len(xs) == 0:
                continue
            mid = 0.5 * (float(xs.min()) + float(xs.max()))
            half = max(3.5, 0.5 * (float(xs.max()) - float(xs.min())) + 1.0)
            u = (np.arange(w, dtype=np.float32) - mid) / half
            # Sleeves sit slightly behind chest bow front and curve cylindrically
            sleeve_apex = max(6.5, float(z_apex_row[y]) - 1.8)
            sleeve_rz = min(7.5, half * 0.85)
            z_row = (sleeve_apex - sleeve_rz) + sleeve_rz * np.sqrt(np.clip(1.0 - u * u, 0.0, 1.0))
            z_sleeve[y] = np.where(is_sl[y], z_row, z_sleeve[y])

    torso_non_bow = (in_torso_band | is_neck) & (~bow_px)
    z_torso_combined = np.where(is_sleeve_l | is_sleeve_r, np.maximum(z_torso, z_sleeve), z_torso)
    # Recessed neck explicitly behind chin
    z_torso_combined = np.where(is_neck, np.minimum(z_torso_combined, 7.2), z_torso_combined)
    z[torso_non_bow] = z_torso_combined[torso_non_bow]
    layer_id[torso_non_bow] = 5

    # Chest bow protrudes forward in front of bodice (per side-1-clean y=67..79)
    is_bow = in_torso_band & bow_px
    bow_cy = 73.5 + head_dy
    bow_l = np.exp(-0.5 * (((xx - 38.5) / 4.2) ** 2 + ((yy - bow_cy) / 5.2) ** 2))
    bow_r = np.exp(-0.5 * (((xx - 47.5) / 4.2) ** 2 + ((yy - bow_cy) / 5.2) ** 2))
    bow_knot = np.exp(-0.5 * (((xx - cx_char) / 2.6) ** 2 + ((yy - (bow_cy - 1.0)) / 3.0) ** 2))
    z_bow = z_torso + 2.4 * np.maximum(bow_l, bow_r) + 2.0 * bow_knot + 0.8
    z[is_bow] = z_bow[is_bow]
    layer_id[is_bow] = 6

    # --- 7. Flowing side hair (hair_l, hair_r) ---
    # Upper cheek-framing curls (y=48..66, closer to face) sit in front of shoulders (cast shoulder shadow!);
    # lower long back/side hair drapes behind sleeves with rounded wavy ridges.
    is_hair_sides = (regions == rid_hair_l) | (regions == rid_hair_r)
    z_hair_sides = np.zeros_like(z)
    for rid_h, is_left in ((rid_hair_l, True), (rid_hair_r, False)):
        hm = regions == rid_h
        for y in range(h):
            xs = np.where(hm[y])[0]
            if len(xs) == 0:
                continue
            mid = 0.5 * (float(xs.min()) + float(xs.max()))
            half = max(3.0, 0.5 * (float(xs.max()) - float(xs.min())) + 1.0)
            u = (np.arange(w, dtype=np.float32) - mid) / half
            dome = np.sqrt(np.clip(1.0 - u * u, 0.0, 1.0))
            # Transition smoothly from cheek lock (y=50, forward) to flowing back hair (y=75+, recessed)
            t_back = np.clip((y - (54.0 + head_dy)) / 18.0, 0.0, 1.0)
            base_z = (1.0 - t_back) * 6.5 + t_back * (-3.5)
            # Inner cheek curls (closer to neck) stay slightly forward over collarbone
            inner_boost = (1.0 - t_back) * 3.5 * np.exp(-0.5 * (((np.arange(w, dtype=np.float32) - (29.0 if is_left else 57.0)) / 4.5) ** 2))
            strand_rip = 0.9 * np.sin((np.arange(w, dtype=np.float32) - mid) * 0.75 + y * 0.14)
            z_hair_sides[y] = np.where(hm[y], base_z + 5.8 * dome + inner_boost + strand_rip, z_hair_sides[y])

    z[is_hair_sides] = z_hair_sides[is_hair_sides]
    layer_id[is_hair_sides] = 7

    # --- 8. Pleated skirt & white lace ruffle (regions == skirt) ---
    is_skirt = regions == rid_skirt
    z_skirt = np.zeros_like(z)
    for y in range(h):
        xs = np.where(is_skirt[y])[0]
        if len(xs) == 0:
            continue
        mid = 0.5 * (float(xs.min()) + float(xs.max()))
        half = max(6.0, 0.5 * (float(xs.max()) - float(xs.min())) + 1.5)
        u = (np.arange(w, dtype=np.float32) - mid) / half
        # Front apex tracks side-1-clean skirt flare (y=81..104 -> z rises up to +20!)
        apex = max(9.5, float(z_apex_row[y]))
        rz_sk = min(14.5, max(8.5, half * 0.65))
        # Pleats on navy skirt (y < 95) and scalloped lace wave on ruffle (y >= 95)
        x_arr = np.arange(w, dtype=np.float32)
        pleat = 0.95 * np.cos((x_arr - mid) * 0.72) if y < 95 else 0.75 * np.cos((x_arr - mid) * 0.95)
        z_row = (apex - rz_sk) + rz_sk * np.sqrt(np.clip(1.0 - u * u, 0.0, 1.0)) + pleat
        z_skirt[y] = np.where(is_skirt[y], z_row, z_skirt[y])

    z[is_skirt] = z_skirt[is_skirt]
    layer_id[is_skirt] = 8

    # --- 9. Twin separated legs, ruffled socks & platform shoes (body in y >= 104) ---
    is_legs = (regions == rid_body) & (yy >= 104)
    z_legs = np.zeros_like(z)
    for y in range(104, h):
        if not np.any(is_legs[y]):
            continue
        apex = float(z_apex_row[y])
        # Split left leg (x <= 43) and right leg (x >= 44) into two distinct cylinders!
        for x_lo, x_hi in ((0, 44), (44, w)):
            xs = np.where(is_legs[y, x_lo:x_hi])[0] + x_lo
            if len(xs) == 0:
                continue
            mid = 0.5 * (float(xs.min()) + float(xs.max()))
            half = max(3.5, 0.5 * (float(xs.max()) - float(xs.min())) + 0.8)
            u = (np.arange(w, dtype=np.float32) - mid) / half
            # Upper thighs are tucked under skirt; shoes protrude forward at y >= 121
            rz_leg = min(7.5, half * 0.85)
            leg_apex = min(apex, 7.5) if y < 116 else apex
            z_row = (leg_apex - rz_leg) + rz_leg * np.sqrt(np.clip(1.0 - u * u, 0.0, 1.0))
            sl = is_legs[y] & (np.arange(w) >= x_lo) & (np.arange(w) < x_hi)
            z_legs[y] = np.where(sl, z_row, z_legs[y])

    z[is_legs] = z_legs[is_legs]
    layer_id[is_legs] = 9

    # --- 10. Cat tail (behind skirt/legs, curved tubular cross-section) ---
    is_tail = regions == rid_tail
    z_tail = np.zeros_like(z)
    if np.any(is_tail):
        # Compute vertical cross-section per column x along the tail curve
        for x in range(w):
            ys = np.where(is_tail[:, x])[0]
            if len(ys) == 0:
                continue
            mid_y = 0.5 * (float(ys.min()) + float(ys.max()))
            half_y = max(2.5, 0.5 * (float(ys.max()) - float(ys.min())) + 0.8)
            v = (np.arange(h, dtype=np.float32) - mid_y) / half_y
            # Tail starts deep behind body at root (x~57, z~-12) and curves slightly forward at tip (x~80, z~-4)
            t_tip = np.clip((x - 56.0) / 26.0, 0.0, 1.0)
            base_z = -12.5 + 6.5 * t_tip
            z_col = base_z + 4.5 * np.sqrt(np.clip(1.0 - v * v, 0.0, 1.0))
            z_tail[:, x] = np.where(is_tail[:, x], z_col, z_tail[:, x])
    z[is_tail] = z_tail[is_tail]
    layer_id[is_tail] = 10

    # Fallback for any remaining opaque pixel not caught above
    unassigned = opaque & (layer_id == 0)
    if np.any(unassigned):
        z[unassigned] = 4.0
        layer_id[unassigned] = 5

    # Gentle intra-layer smoothing (sigma=0.85) so Sobel normals on cheeks/torso/skirt
    # are smooth while NEVER blurring across overhang cliffs (bangs->face, chin->neck,
    # skirt->thighs, body->tail).
    z_smooth = z.copy()
    for lid in range(1, 11):
        m = layer_id == lid
        if not np.any(m):
            continue
        sig = 0.95 if lid in (1, 2, 5, 8, 9) else 0.70
        sm = _masked_gaussian_blur(z, m, sigma=sig)
        z_smooth[m] = sm[m]

    # Fixed physical Z normalization [-14.0 .. +23.0] -> [0..1]
    z_min_phys = -14.0
    z_max_phys = 23.0
    depth_norm = np.zeros((h, w), dtype=np.float32)
    depth_norm[opaque] = np.clip((z_smooth[opaque] - z_min_phys) / (z_max_phys - z_min_phys), 0.0, 1.0)

    aux_masks = {
        "opaque": opaque,
        "face": is_face,
        "bangs": is_head_hair,
        "neck": is_neck,
        "skirt": is_skirt,
        "legs": is_legs,
        "tail": is_tail,
        "layer_id": layer_id,
    }
    return depth_norm, aux_masks


class DepthAnythingV2Runner:
    """Wrapper for Depth Anything V2 Small (Apache-2.0).

    Supports both:
      1) HuggingFace `transformers` + `torch` (`depth-anything/Depth-Anything-V2-Small-hf`)
      2) Lightweight `onnxruntime` + `huggingface_hub` (`onnx-community/depth-anything-v2-small`)
    """

    def __init__(
        self,
        model_id: str = DEFAULT_MODEL_ID,
        device: str = "auto",
        onnx_repo: str = DEFAULT_ONNX_REPO,
        onnx_file: str = DEFAULT_ONNX_FILE,
    ) -> None:
        self.model_id = model_id
        self.backend = ""
        self.device = device

        # Prefer PyTorch/transformers if installed; otherwise use ONNX Runtime
        try:
            import torch
            from transformers import AutoImageProcessor, AutoModelForDepthEstimation

            self.backend = "torch"
            self.torch = torch
            self.device = ("cuda" if torch.cuda.is_available() else "cpu") if device == "auto" else device
            print(f"[DepthB] Loading {model_id} via PyTorch on {self.device}...")
            self.processor = AutoImageProcessor.from_pretrained(model_id)
            self.model = AutoModelForDepthEstimation.from_pretrained(model_id)
            self.model.to(self.device)
            self.model.eval()
            return
        except ImportError:
            pass

        import onnxruntime as ort
        from huggingface_hub import hf_hub_download

        self.backend = "onnx"
        providers = ort.get_available_providers()
        if device == "cuda" or (device == "auto" and "CUDAExecutionProvider" in providers):
            chosen = ["CUDAExecutionProvider", "CPUExecutionProvider"]
        else:
            chosen = ["CPUExecutionProvider"]
        self.device = chosen[0]
        print(f"[DepthB] Loading {onnx_repo}/{onnx_file} via ONNX Runtime ({self.device})...")
        try:
            model_path = hf_hub_download(repo_id=onnx_repo, filename=onnx_file, local_files_only=True)
        except Exception:
            model_path = hf_hub_download(repo_id=onnx_repo, filename=onnx_file)
        self.session = ort.InferenceSession(model_path, providers=chosen)
        self.input_name = self.session.get_inputs()[0].name
        self.output_name = self.session.get_outputs()[0].name

    def _predict_8x_depth(self, ref_8x: Image.Image) -> np.ndarray:
        """Predict raw depth map at exact `ref_8x` (H, W) resolution."""
        if self.backend == "torch":
            torch = self.torch
            inputs = self.processor(images=ref_8x, return_tensors="pt")
            inputs = {k: v.to(self.device) for k, v in inputs.items()}
            with torch.no_grad():
                outputs = self.model(**inputs)
                predicted_depth = outputs.predicted_depth  # [1, H', W']
            pred_8x = torch.nn.functional.interpolate(
                predicted_depth.unsqueeze(1),
                size=(ref_8x.height, ref_8x.width),
                mode="bicubic",
                align_corners=False,
            ).squeeze().cpu().numpy().astype(np.float32)
            return pred_8x

        # ONNX backend: exact Depth-Anything-V2-Small preprocessor
        # Resize shorter side to 518 keeping aspect ratio rounded to multiples of 14 (ViT patch size)
        rw, rh = ref_8x.size
        scale = 518.0 / min(rw, rh)
        nw = max(14, int(round((rw * scale) / 14.0)) * 14)
        nh = max(14, int(round((rh * scale) / 14.0)) * 14)
        resized = ref_8x.resize((nw, nh), Image.BICUBIC)
        arr = np.array(resized, dtype=np.float32) / 255.0
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        norm = (arr - mean) / std
        tensor = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)

        raw_out = self.session.run([self.output_name], {self.input_name: tensor})[0]
        pred_small = np.squeeze(raw_out).astype(np.float32)
        # Upsample back to exact ref_8x size with bicubic Pillow float image
        ph, pw = pred_small.shape
        pred_img = Image.frombytes("F", (pw, ph), pred_small.astype("<f4").tobytes()).resize((rw, rh), Image.BICUBIC)
        return np.array(pred_img, dtype=np.float32)

    def estimate_native_depth(
        self,
        comp_img: Image.Image,
        scale: int = 8,
        pad_native: int = 6,
    ) -> np.ndarray:
        """Run Depth Anything V2 Small on 8x white-bg `prep-ref` image and 8x8-median downsample."""
        w, h = comp_img.size
        opaque = np.array(comp_img.convert("RGBA"), dtype=np.uint8)[..., 3] > 0

        # Exact same 8x flat-white prep as `px.py prep-ref` (small white margin avoids border artifacts)
        ref_8x = prep_reference_image(comp_img, scale=scale, bg="white", pad_native=pad_native).convert("RGB")
        pred_8x = self._predict_8x_depth(ref_8x)

        # Crop away the white padding back to exact (h*scale, w*scale)
        p_px = pad_native * scale
        crop = pred_8x[p_px : p_px + h * scale, p_px : p_px + w * scale]

        # Exact 8x8 block median downsampling back to native (h, w)
        blocks = crop.reshape(h, scale, w, scale)
        native_raw = np.median(blocks, axis=(1, 3)).astype(np.float32)

        # Ensure orientation is strictly "brighter = closer to viewer":
        # foreground character median MUST be greater than background border median.
        bg_mask = ~opaque
        if np.any(opaque) and np.any(bg_mask):
            if float(np.median(native_raw[opaque])) < float(np.median(native_raw[bg_mask])):
                native_raw = -native_raw

        # Robust normalization strictly over opaque character pixels to [0..1]
        depth_norm = np.zeros((h, w), dtype=np.float32)
        if np.any(opaque):
            vals = native_raw[opaque]
            lo = float(np.percentile(vals, 1.5))
            hi = float(np.percentile(vals, 99.0))
            span = max(1e-5, hi - lo)
            depth_norm[opaque] = np.clip((vals - lo) / span, 0.0, 1.0)

        return depth_norm


def build_depth_source_c(
    depth_a: np.ndarray,
    depth_b: np.ndarray,
    aux_masks: Dict[str, np.ndarray],
    macro_b_weight: float = 0.28,
    detail_b_weight: float = 0.52,
    detail_sigma: float = 4.5,
) -> np.ndarray:
    """Source C: Hybrid fusion of Source A (macro 3D form) + Source B (surface details).

    Extracts zero-mean high/mid-frequency detail from Depth Anything V2 (hair strands,
    pleats, bow folds, cheek contours) via normalized masked Gaussian high-pass and
    fuses it onto Source A's geometrically accurate front/side volume while preserving
    crisp bangs->forehead, chin->neck, and skirt->thigh overhangs for self-shadowing.
    """
    opaque = aux_masks["opaque"]
    layer_id = aux_masks["layer_id"]

    # High-pass surface relief from Source B (strictly inside opaque mask, no border bleed)
    b_low = _masked_gaussian_blur(depth_b, opaque, sigma=detail_sigma)
    b_detail = np.where(opaque, depth_b - b_low, 0.0).astype(np.float32)
    # Clamp extreme single-pixel AI spikes so Sobel normals stay crisp & noise-free
    b_detail = np.clip(b_detail, -0.14, 0.14)

    # Gently match Source B macro distribution to Source A within opaque mask
    b_matched = np.zeros_like(depth_a, dtype=np.float32)
    if np.any(opaque):
        a_mean = float(depth_a[opaque].mean())
        a_std = float(depth_a[opaque].std()) + 1e-5
        b_mean = float(depth_b[opaque].mean())
        b_std = float(depth_b[opaque].std()) + 1e-5
        b_matched[opaque] = np.clip((depth_b[opaque] - b_mean) * (a_std / b_std) + a_mean, 0.0, 1.0)

    # Fuse: mostly A macro (true side-view thickness) + subtle B macro + rich B detail
    fused = np.zeros_like(depth_a, dtype=np.float32)
    fused[opaque] = (
        (1.0 - macro_b_weight) * depth_a[opaque]
        + macro_b_weight * b_matched[opaque]
        + detail_b_weight * b_detail[opaque]
    )

    # Preserve critical anatomical depth ordering from Source A so self-shadowing stays crisp:
    # 1) Tail stays behind torso/skirt
    tail = aux_masks["tail"]
    if np.any(tail):
        fused[tail] = np.minimum(fused[tail], depth_a[tail] + 0.05)

    # 2) Bangs stay visibly proud of forehead/face directly beneath them
    bangs = aux_masks["bangs"]
    face = aux_masks["face"]
    if np.any(bangs) and np.any(face):
        fused[bangs] = np.maximum(fused[bangs], depth_a[bangs] - 0.02)
        fused[face] = np.minimum(fused[face], depth_a[face] + 0.025)

    # 3) Neck stays recessed behind chin
    neck = aux_masks["neck"]
    if np.any(neck):
        fused[neck] = np.minimum(fused[neck], depth_a[neck] + 0.02)

    # Tiny intra-layer denoise (sigma=0.45) to keep pixel-art shading clean without losing detail
    clean = fused.copy()
    for lid in range(1, 11):
        m = layer_id == lid
        if np.any(m):
            clean[m] = _masked_gaussian_blur(fused, m, sigma=0.45)[m]

    out = np.zeros_like(depth_a, dtype=np.float32)
    if np.any(opaque):
        vals = clean[opaque]
        lo = float(np.percentile(vals, 0.5))
        hi = float(np.percentile(vals, 99.5))
        span = max(1e-5, hi - lo)
        out[opaque] = np.clip((vals - lo) / span, 0.0, 1.0)
    return out


def resolve_side_path(explicit: Optional[Path]) -> Path:
    if explicit is not None:
        if not explicit.exists():
            raise FileNotFoundError(f"Side view not found: {explicit}")
        return explicit
    for cand in DEFAULT_SIDE_CANDIDATES:
        if cand.exists():
            return cand
    raise FileNotFoundError(
        "Side view not found. Expected art/source/model-sheet/side-1-clean.png or side-1.png"
    )


def parse_modes(raw: str) -> List[str]:
    modes = [m.strip().lower() for m in raw.split(",") if m.strip()]
    valid = {"a", "b", "c"}
    for m in modes:
        if m not in valid:
            raise ValueError(f"Invalid mode {m!r}; expected subset of a,b,c")
    return modes


def main(argv: Optional[Iterable[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Generate 16-bit 2.5D height maps (Sources A, B, C) for puppet idle-0/1."
    )
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Canonical art/source directory")
    parser.add_argument("--side", type=Path, default=None, help="Aligned side-view PNG (default: side-1-clean.png)")
    parser.add_argument("--regions-dir", type=Path, default=DEFAULT_OUT_DIR, help="Directory with idle-*.regions.png")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR, help="Output directory for idle-*.depth*.png")
    parser.add_argument("--modes", default="a,b,c", help="Comma-separated modes to build: a,b,c (default: a,b,c)")
    parser.add_argument("--model", default=DEFAULT_MODEL_ID, help="HuggingFace model ID for Source B")
    parser.add_argument("--device", default="auto", choices=("auto", "cuda", "cpu"), help="Inference device for Source B")
    parser.add_argument("--editor-root", type=Path, default=DEFAULT_EDITOR_ROOT, help="Editor root for manifest registration")
    parser.add_argument("--no-register-editor", action="store_true", help="Skip registering depth PNGs in editor manifest")
    args = parser.parse_args(list(argv) if argv is not None else None)

    modes = parse_modes(args.modes)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    side_path = resolve_side_path(args.side)
    side_rgba = np.array(Image.open(side_path).convert("RGBA"), dtype=np.uint8)
    print(f"[make_depth] Using side view: {side_path}")

    runner: Optional[DepthAnythingV2Runner] = None
    if "b" in modes or "c" in modes:
        if "b" in modes or not all((args.out_dir / f"idle-{i}.depth-b.png").exists() for i in (0, 1)):
            runner = DepthAnythingV2Runner(model_id=args.model, device=args.device)

    for frame_idx, head_dy in ((0, 0), (1, 1)):
        comp_img, comp_rgba, comp_labels = compose_idle_frame(
            args.source, frame_idx, head_dy, regions_dir=args.regions_dir
        )
        opaque = comp_rgba[..., 3] > 0

        depth_a: Optional[np.ndarray] = None
        aux_masks: Optional[Dict[str, np.ndarray]] = None
        if "a" in modes or "c" in modes:
            depth_a, aux_masks = build_depth_source_a(comp_rgba, comp_labels, side_rgba, head_dy=head_dy)
            if "a" in modes:
                p_a = args.out_dir / f"idle-{frame_idx}.depth-a.png"
                save_depth16_png(depth_a, opaque, p_a)
                print(
                    f"[A] idle-{frame_idx} -> {p_a} | mean={depth_a[opaque].mean():.3f} "
                    f"bangs={depth_a[aux_masks['bangs']].mean():.3f} face={depth_a[aux_masks['face']].mean():.3f} "
                    f"tail={depth_a[aux_masks['tail']].mean():.3f}"
                )

        depth_b: Optional[np.ndarray] = None
        p_b = args.out_dir / f"idle-{frame_idx}.depth-b.png"
        if "b" in modes:
            assert runner is not None
            depth_b = runner.estimate_native_depth(comp_img, scale=8, pad_native=6)
            save_depth16_png(depth_b, opaque, p_b)
            print(
                f"[B] idle-{frame_idx} -> {p_b} | mean={depth_b[opaque].mean():.3f} "
                f"p10={np.percentile(depth_b[opaque], 10):.3f} p90={np.percentile(depth_b[opaque], 90):.3f}"
            )
        elif "c" in modes and p_b.exists():
            depth_b, _ = load_depth_norm(p_b)

        canonical_path = args.out_dir / f"idle-{frame_idx}.depth.png"
        if "c" in modes:
            assert depth_a is not None and aux_masks is not None and depth_b is not None
            depth_c = build_depth_source_c(depth_a, depth_b, aux_masks)
            p_c = args.out_dir / f"idle-{frame_idx}.depth-c.png"
            save_depth16_png(depth_c, opaque, p_c)
            shutil.copy2(p_c, canonical_path)
            print(
                f"[C] idle-{frame_idx} -> {p_c} (and {canonical_path.name}) | mean={depth_c[opaque].mean():.3f} "
                f"bangs={depth_c[aux_masks['bangs']].mean():.3f} face={depth_c[aux_masks['face']].mean():.3f} "
                f"tail={depth_c[aux_masks['tail']].mean():.3f}"
            )
        elif "a" in modes and not canonical_path.exists():
            shutil.copy2(args.out_dir / f"idle-{frame_idx}.depth-a.png", canonical_path)

        if not args.no_register_editor and canonical_path.exists():
            # Register canonical depth map in art/source/edit/manifest.json so pixel editor
            # can open it as an editable grayscale layer with the color sprite as `ref` (Q toggle).
            reg = register_editor_frame(
                sprite_path=canonical_path,
                ref_img=comp_img,
                editor_root=args.editor_root,
                who="depth",
                anim="idle",
                frame_n=frame_idx,
                baseline=129,
                ms=650,
            )
            print(f"[Editor] Registered depth/idle-{frame_idx} -> {reg['manifest']} (sprite={reg['sprite']})")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
