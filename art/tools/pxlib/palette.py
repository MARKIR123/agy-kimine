"""Palette locking, reference image prep, and integer-checked pixel scaling."""

from pathlib import Path
from typing import List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image

from .bg_clean import keep_main_component_and_strip_orphans

INK_RGB = (27, 20, 46)


def load_palette(ref_path: Path) -> np.ndarray:
    """Extract unique opaque RGB colors (N, 3) uint8 from a reference sprite PNG."""
    im = Image.open(ref_path).convert("RGBA")
    arr = np.array(im, dtype=np.uint8)
    opaque = arr[arr[..., 3] > 0][:, :3]
    if len(opaque) == 0:
        raise ValueError(f"Reference image has no opaque pixels: {ref_path}")
    return np.unique(opaque, axis=0)


def quantize_to_ref_palette(
    rgba: np.ndarray,
    ref_pal: np.ndarray,
    new_color_thresh: float = 42.0,
    max_colors: int = 48,
    min_cluster_px: int = 3,
    merge_radius: float = 24.0,
) -> Tuple[np.ndarray, List[Tuple[int, int, int]]]:
    """
    Lock opaque pixels to `ref_pal` (e.g. idle-0's 39-color palette).
    Pixels whose Euclidean RGB distance to `ref_pal` exceeds `new_color_thresh`
    are medoid-clustered and preserved as frame-specific colors up to `max_colors`.
    Returns `(quantized_rgba, used_new_colors)`.
    """
    out = rgba.copy()
    mask = out[..., 3] > 0
    pix = out[mask, :3].astype(np.float32)
    if len(pix) == 0:
        return out, []

    pal_u8 = np.asarray(ref_pal, dtype=np.uint8)
    pal_f = pal_u8.astype(np.float32)
    dists_sq = np.sum((pix[:, None, :] - pal_f[None, :, :]) ** 2, axis=2)
    nearest_idx = np.argmin(dists_sq, axis=1)
    min_dist = np.sqrt(dists_sq[np.arange(len(pix)), nearest_idx])

    extra_colors: List[np.ndarray] = []
    outlier_mask = min_dist > float(new_color_thresh)
    max_extra = max(0, int(max_colors) - len(pal_u8))
    if np.any(outlier_mask) and max_extra > 0:
        rem = pix[outlier_mask].copy()
        while len(rem) >= min_cluster_px and len(extra_colors) < max_extra:
            bins = (rem // 16).astype(np.int32)
            ubins, counts = np.unique(bins, axis=0, return_counts=True)
            best_bin = ubins[int(np.argmax(counts))]
            in_bin = np.all(bins == best_bin, axis=1)
            center = np.median(rem[in_bin], axis=0)
            d_c = np.sqrt(np.sum((rem - center[None, :]) ** 2, axis=1))
            cluster = rem[d_c <= merge_radius]
            if len(cluster) < min_cluster_px:
                break
            final_c = np.round(np.median(cluster, axis=0)).astype(np.uint8)
            extra_colors.append(final_c)
            rem = rem[d_c > merge_radius]

    full_pal = (
        np.vstack([pal_u8, np.array(extra_colors, dtype=np.uint8)])
        if extra_colors
        else pal_u8
    )
    full_f = full_pal.astype(np.float32)
    d2 = np.sum((pix[:, None, :] - full_f[None, :, :]) ** 2, axis=2)
    mapped = full_pal[np.argmin(d2, axis=1)]
    out[mask, :3] = mapped

    used_set = set(map(tuple, mapped.tolist()))
    ref_set = set(map(tuple, pal_u8.tolist()))
    used_new = sorted(used_set - ref_set)
    return out, used_new


def parse_bg_color(bg: str) -> Tuple[int, int, int, int]:
    """Parse background color string ('white', 'black', 'transparent', or '#RRGGBB')."""
    s = bg.strip().lower()
    if s == "white":
        return (255, 255, 255, 255)
    if s == "black":
        return (0, 0, 0, 255)
    if s in ("transparent", "none"):
        return (0, 0, 0, 0)
    if s.startswith("#") and len(s) == 7:
        return (int(s[1:3], 16), int(s[3:5], 16), int(s[5:7], 16), 255)
    if len(s) == 6 and all(c in "0123456789abcdef" for c in s):
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), 255)
    raise ValueError(f"Unsupported --bg color: {bg!r} (expected white, black, transparent, or #RRGGBB)")


def prep_reference_image(
    sprite_rgba: Image.Image,
    scale: int = 8,
    bg: str = "white",
    pad_native: int = 6,
    frame_size: Optional[Tuple[int, int]] = None,
) -> Image.Image:
    """
    Prepare a crisp nearest-neighbor upscaled reference image on a flat background
    for Gemini image-to-image or Veo video generation. Only positive integer `scale` is allowed.
    When `frame_size=(W, H)` is provided (e.g. `(1080, 1920)` for 9:16 Veo), centers the
    exact integer-scaled sprite onto a flat `W x H` canvas so the video generator does not
    crop or rescale it.
    """
    if not isinstance(scale, int) or scale < 1:
        raise ValueError(f"Reference prep scale must be a positive integer; got {scale!r}")
    bg_rgba = parse_bg_color(bg)
    src = sprite_rgba.convert("RGBA")
    if frame_size is not None:
        fw, fh = int(frame_size[0]), int(frame_size[1])
        sw, sh = src.width * scale, src.height * scale
        if sw > fw or sh > fh:
            raise ValueError(
                f"Scaled sprite ({sw}x{sh} at {scale}x) exceeds target --frame {fw}x{fh}; use a smaller integer --scale"
            )
        up = src.resize((sw, sh), Image.NEAREST)
        ox = (fw - sw) // 2
        oy = (fh - sh) // 2
        if bg_rgba[3] == 0:
            out = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
            out.alpha_composite(up, (ox, oy))
            return out
        flat = Image.new("RGBA", (fw, fh), bg_rgba)
        flat.alpha_composite(up, (ox, oy))
        return flat.convert("RGB")

    nw = src.width + pad_native * 2
    nh = src.height + pad_native * 2
    padded = Image.new("RGBA", (nw, nh), (0, 0, 0, 0))
    padded.paste(src, (pad_native, pad_native), src)
    up = padded.resize((nw * scale, nh * scale), Image.NEAREST)
    if bg_rgba[3] == 0:
        return up
    flat = Image.new("RGBA", up.size, bg_rgba)
    flat.alpha_composite(up, (0, 0))
    return flat.convert("RGB")


def outline_aware_pixel_rescale(
    native_rgba: Image.Image,
    target_h: int,
    outline_rgb: Tuple[int, int, int] = INK_RGB,
) -> Image.Image:
    """
    Non-integer pixel-art rescale that separates the 1px dark outer silhouette outline
    from interior colors before scaling, then re-strokes a uniform 1px outline.
    Should only be invoked when explicitly requested (`--resize-to H`).
    """
    arr = np.array(native_rgba.convert("RGBA"), dtype=np.uint8)
    sh, sw = arr.shape[:2]
    scale = target_h / float(sh)
    target_w = max(1, int(round(sw * scale)))

    alpha = arr[..., 3] >= 128
    pad_a = np.pad(alpha, 1, mode="constant", constant_values=False)
    erode4 = (
        alpha
        & pad_a[:-2, 1:-1]
        & pad_a[2:, 1:-1]
        & pad_a[1:-1, :-2]
        & pad_a[1:-1, 2:]
    )
    outer_rim = alpha & (~erode4)

    rgb = arr[..., :3]
    lum = (
        rgb[..., 0].astype(np.int16) * 3
        + rgb[..., 1].astype(np.int16) * 6
        + rgb[..., 2].astype(np.int16)
    ) // 10
    is_dark_rim = outer_rim & (lum < 75)

    fill_rgb = rgb.copy()
    known = alpha & (~is_dark_rim)
    for _ in range(3):
        next_rgb = fill_rgb.copy()
        next_known = known.copy()
        ys_u, xs_u = np.where(~known)
        for y, x in zip(ys_u, xs_u):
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

    alpha_u8 = alpha.astype(np.uint8) * 255
    alpha_up = np.array(
        Image.fromarray(alpha_u8).resize((target_w, target_h), Image.BILINEAR),
        dtype=np.uint8,
    ) >= 128
    fill_up = np.array(
        Image.fromarray(fill_rgb).resize((target_w, target_h), Image.NEAREST),
        dtype=np.uint8,
    )

    pad_u = np.pad(alpha_up, 1, mode="constant", constant_values=False)
    erode4_u = (
        alpha_up
        & pad_u[:-2, 1:-1]
        & pad_u[2:, 1:-1]
        & pad_u[1:-1, :-2]
        & pad_u[1:-1, 2:]
    )
    new_outer_rim = alpha_up & (~erode4_u)

    out = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    out[alpha_up, :3] = fill_up[alpha_up]
    out[alpha_up, 3] = 255
    out[new_outer_rim, :3] = outline_rgb
    for y in range(2, min(14, target_h)):
        xs = np.where(alpha_up[y])[0]
        if len(xs) >= 3:
            out[y, xs[1:-1], :3] = fill_up[y, xs[1:-1]]

    final_mask = keep_main_component_and_strip_orphans(out[..., 3] > 0)
    out[~final_mask] = (0, 0, 0, 0)
    return Image.fromarray(out)


def scale_sprite_checked(
    native_rgba: Image.Image,
    target_h: Optional[int] = None,
    resize_to: Optional[int] = None,
) -> Tuple[Image.Image, Optional[str]]:
    """
    Enforce integer-only scaling by default when matching a target sprite height:
      - If `resize_to` is None:
          * If `target_h` is None or `target_h == native_h`: keep native (no warning).
          * If `target_h > native_h` and `target_h % native_h == 0`: exact integer nearest-neighbor upscale.
          * Otherwise: keep native size unchanged and return an informative warning advising
            either to keep native size or pass explicit `--resize-to H`.
      - If `resize_to` is explicitly given:
          * If exact integer multiple of `native_h`: nearest-neighbor upscale cleanly.
          * Otherwise: apply `outline_aware_pixel_rescale` AND return an explicit warning about
            non-integer pixel-art scaling (risk of uneven outline stepping).
    """
    cur_w, cur_h = native_rgba.size
    if resize_to is not None:
        if resize_to <= 0:
            raise ValueError(f"--resize-to height must be positive; got {resize_to}")
        if resize_to == cur_h:
            return native_rgba.copy(), None
        if resize_to > cur_h and (resize_to % cur_h == 0):
            mult = resize_to // cur_h
            return native_rgba.resize((cur_w * mult, cur_h * mult), Image.NEAREST), None
        ratio = resize_to / float(cur_h)
        warn = (
            f"WARNING: non-integer resize requested (--resize-to {resize_to} from native height {cur_h}, "
            f"factor {ratio:.3f}x); outline-aware rescaling applied, inspect edges/outlines carefully."
        )
        return outline_aware_pixel_rescale(native_rgba, target_h=resize_to), warn

    if target_h is None or target_h == cur_h:
        return native_rgba.copy(), None
    if target_h > cur_h and (target_h % cur_h == 0):
        mult = target_h // cur_h
        return native_rgba.resize((cur_w * mult, cur_h * mult), Image.NEAREST), None

    ratio = target_h / float(cur_h)
    note = (
        f"NOTE: native sprite height {cur_h}px differs from target {target_h}px "
        f"(non-integer factor {ratio:.3f}x); keeping crisp native {cur_w}x{cur_h} size. "
        f"Pass --resize-to {target_h} explicitly if non-integer scaling is required."
    )
    return native_rgba.copy(), note
