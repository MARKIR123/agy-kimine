"""AI Video -> Pixel-Art Clip Pipeline (`px.py from-clip`).

Decoupled from video generation backends (Veo, Flow, Kling, Runway, or pre-extracted
frame folders). Supports:
  - Auto-detection of fractional/integer pixel scale and grid phase from frame 0 + --ref-start
    (e.g. Veo 1080x1920 @ ~12.31x), or explicit --scale N.
  - Global micro-drift tracking anchored to frame 0 + subpixel grid-boundary snapping.
  - Chroma keying (--bg 00ff00) + 1px anti-spill suppression + inner-core mode/median sampling.
  - Pose-difference keyframe selection (2-8 keyframes, default auto 3-5, 200-400ms cadence).
  - Separate output of video reference frames (`ref/`) vs style-locked editable final frames
    (`final/` & `key-XX.png`) with blurry-blob hints (e.g. fuzzy tail/sleeves) and automatic
    `clean-review` manifest registration (`review/manifest.json` compatible with `px.py review-set`
    and `art/tools/editor/` side-by-side compare mode: left = video ref, right = editable final).
  - Playback-time `shake` proposal on the peak keyframe in `timing.json`.
"""

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

TOOLS_DIR = Path(__file__).resolve().parents[1]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check as sprite_check  # noqa: E402
from .bg_clean import (  # noqa: E402
    keep_main_component_and_strip_orphans,
    remove_white_background,
)
from .model_sheet import measure_view_extents  # noqa: E402
from .palette import (  # noqa: E402
    INK_RGB,
    load_palette,
    parse_bg_color,
    quantize_to_ref_palette,
)
from .review_set import build_review_set  # noqa: E402
from .speckle import detect_speckles  # noqa: E402
from .whites import clean_whites  # noqa: E402


DEFAULT_PEAK_SHAKE: Dict = {
    "axis": "x",
    "amp": 1,
    "periodMs": 80,
    "cycles": 3,
    "partHints": ["ears", "tail"],
    "note": "播放期整像素 1px 方波轻抖（猫伸懒腰顶点哆嗦），可选叠加耳/尾微抖，不靠多画抖动帧",
}


def parse_bg_rgb(bg: str) -> Optional[Tuple[int, int, int]]:
    """Parse --bg string ('00ff00', '#00ff00', 'white', 'black', 'none'/'auto')."""
    s = bg.strip().lower()
    if s in ("none", "auto", ""):
        return None
    if len(s) == 6 and all(c in "0123456789abcdef" for c in s):
        s = "#" + s
    rgba = parse_bg_color(s)
    if rgba[3] == 0:
        return None
    return (rgba[0], rgba[1], rgba[2])


def parse_face_parts_spec(spec: Optional[str]) -> Dict[str, str]:
    """Parse '--face-parts eyes=closed,mouth=open' into {'eyes': 'closed', 'mouth': 'open'}."""
    if not spec:
        return {}
    out: Dict[str, str] = {}
    for item in spec.split(","):
        tok = item.strip()
        if not tok:
            continue
        if "=" not in tok:
            raise ValueError(f"Invalid --face-parts entry {tok!r}; expected slot=name (e.g. eyes=closed)")
        slot, name = tok.split("=", 1)
        slot = slot.strip()
        name = name.strip()
        if not slot or not name:
            raise ValueError(f"Invalid --face-parts entry {tok!r}")
        out[slot] = name
    return out


def probe_video_fps(video_path: Path, default_fps: float = 24.0) -> float:
    """Query video frame rate via ffprobe, falling back to `default_fps`."""
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return float(default_fps)
    try:
        proc = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=r_frame_rate,avg_frame_rate",
                "-of",
                "json",
                str(video_path),
            ],
            capture_output=True,
            text=True,
            check=True,
            timeout=15,
        )
        info = json.loads(proc.stdout)
        streams = info.get("streams", [])
        if streams:
            for key in ("avg_frame_rate", "r_frame_rate"):
                rate = streams[0].get(key, "")
                if rate and "/" in rate:
                    num, den = rate.split("/", 1)
                    nf, df = float(num), float(den)
                    if df > 0 and nf > 0:
                        return nf / df
    except Exception:
        pass
    return float(default_fps)


def decode_video_frames(
    source_path: Path,
    fps_override: Optional[float] = None,
    max_frames: Optional[int] = None,
) -> Tuple[List[np.ndarray], float]:
    """
    Decode video frames as RGB uint8 numpy arrays.
    Accepts either a video file (.mp4/.mov/.webm/.mkv/.avi) via ffmpeg or a directory of PNG/JPG frames.
    """
    if source_path.is_dir():
        paths = sorted(
            [p for p in source_path.iterdir() if p.suffix.lower() in (".png", ".jpg", ".jpeg", ".bmp")]
        )
        if not paths:
            raise ValueError(f"No image frames found in directory: {source_path}")
        if max_frames is not None:
            paths = paths[:max_frames]
        frames = [np.array(Image.open(p).convert("RGB"), dtype=np.uint8) for p in paths]
        return frames, float(fps_override or 24.0)

    if not source_path.exists():
        raise FileNotFoundError(f"Video source not found: {source_path}")

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found in PATH; install ffmpeg or pass a directory of PNG frames")

    fps = float(fps_override) if fps_override else probe_video_fps(source_path, default_fps=24.0)

    with tempfile.TemporaryDirectory(prefix="px_clip_") as tmp:
        out_pat = str(Path(tmp) / "f_%05d.png")
        cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(source_path)]
        if fps_override:
            cmd += ["-vf", f"fps={fps_override:g}"]
        if max_frames is not None:
            cmd += ["-frames:v", str(int(max_frames))]
        cmd += ["-vsync", "0", out_pat]
        subprocess.run(cmd, check=True, timeout=120)
        paths = sorted(Path(tmp).glob("f_*.png"))
        if not paths:
            raise RuntimeError(f"ffmpeg extracted 0 frames from {source_path}")
        frames = [np.array(Image.open(p).convert("RGB"), dtype=np.uint8) for p in paths]
    return frames, fps


def encode_frames_to_mp4(
    frames_rgb: Sequence[np.ndarray],
    out_mp4: Path,
    fps: float = 24.0,
    crf: int = 18,
) -> Path:
    """Encode RGB frames to an h264 yuv420p MP4 via ffmpeg (used for synthetic test clips)."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found in PATH")
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="px_enc_") as tmp:
        td = Path(tmp)
        for i, arr in enumerate(frames_rgb):
            h, w = arr.shape[:2]
            ew, eh = w - (w % 2), h - (h % 2)
            Image.fromarray(arr[:eh, :ew]).save(td / f"f_{i:05d}.png")
        cmd = [
            ffmpeg,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-framerate",
            f"{fps:g}",
            "-i",
            str(td / "f_%05d.png"),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            str(int(crf)),
            str(out_mp4),
        ]
        subprocess.run(cmd, check=True, timeout=120)
    return out_mp4


def build_chroma_bg_mask(
    rgb: np.ndarray,
    bg_rgb: Optional[Tuple[int, int, int]],
    tol: float = 68.0,
) -> np.ndarray:
    """Build boolean background mask (`True = background`) for a video frame."""
    h, w = rgb.shape[:2]
    if bg_rgb is None:
        corners = np.array([rgb[0, 0], rgb[0, w - 1], rgb[h - 1, 0], rgb[h - 1, w - 1]], dtype=np.float32)
        bg_rgb = tuple(int(v) for v in np.median(corners, axis=0))

    br, bg, bb = int(bg_rgb[0]), int(bg_rgb[1]), int(bg_rgb[2])
    r = rgb[..., 0].astype(np.float32)
    g = rgb[..., 1].astype(np.float32)
    b = rgb[..., 2].astype(np.float32)

    if br >= 245 and bg >= 245 and bb >= 245:
        rgba = remove_white_background(rgb)
        return rgba[..., 3] == 0

    dist = np.sqrt((r - br) ** 2 + (g - bg) ** 2 + (b - bb) ** 2)
    mask = dist <= float(tol)

    is_green_key = (bg >= 180) and (bg - max(br, bb) >= 90)
    if is_green_key:
        green_excess = g - np.maximum(r, b)
        mask |= (green_excess >= 28.0) & (g >= 72.0)
        pad_m = np.pad(mask, 1, mode="constant", constant_values=True)
        near_bg = pad_m[:-2, 1:-1] | pad_m[2:, 1:-1] | pad_m[1:-1, :-2] | pad_m[1:-1, 2:]
        mask |= near_bg & (green_excess >= 16.0) & (g >= 48.0)
    else:
        is_magenta_key = (br >= 180) and (bb >= 180) and (min(br, bb) - bg >= 90)
        if is_magenta_key:
            mag_excess = np.minimum(r, b) - g
            mask |= (mag_excess >= 42.0) & (g <= 120.0) & (dist <= tol * 1.45)

    return mask


def despill_native_edge(
    native_rgba: np.ndarray,
    bg_rgb: Optional[Tuple[int, int, int]],
) -> np.ndarray:
    """1px anti-spill suppression on opaque native pixels touching transparent background."""
    if bg_rgb is None:
        return native_rgba.copy()
    out = native_rgba.copy()
    alpha = out[..., 3] > 0
    if not np.any(alpha):
        return out

    pad_a = np.pad(alpha, 1, mode="constant", constant_values=False)
    touches_bg = alpha & (~(pad_a[:-2, 1:-1] & pad_a[2:, 1:-1] & pad_a[1:-1, :-2] & pad_a[1:-1, 2:]))

    br, bg, bb = int(bg_rgb[0]), int(bg_rgb[1]), int(bg_rgb[2])
    is_green_key = (bg >= 180) and (bg - max(br, bb) >= 90)

    ys, xs = np.where(touches_bg)
    if is_green_key:
        for y, x in zip(ys, xs):
            r, g, b = int(out[y, x, 0]), int(out[y, x, 1]), int(out[y, x, 2])
            mx = max(r, b)
            if g > mx:
                if mx <= 68:
                    out[y, x, 0] = min(r, INK_RGB[0] + 10)
                    out[y, x, 1] = min(g, INK_RGB[1] + 8)
                    out[y, x, 2] = min(b, INK_RGB[2] + 12)
                else:
                    out[y, x, 1] = max(0, int(round(mx * 0.92)))
    else:
        bg_vec = np.array([br, bg, bb], dtype=np.float32)
        bg_norm = float(np.linalg.norm(bg_vec))
        if bg_norm > 1.0:
            for y, x in zip(ys, xs):
                pix = out[y, x, :3].astype(np.float32)
                d = float(np.linalg.norm(pix - bg_vec))
                if d < 95.0:
                    out[y, x, :3] = np.clip(pix - 0.25 * (bg_vec - pix), 0, 255).astype(np.uint8)
    return out


def _prepare_ref_match_samples(ref_rgba: np.ndarray):
    """Precompute foreground and outer-ring sample coordinates on `ref_rgba` for fast correlation."""
    ref_fg = ref_rgba[..., 3] > 0
    ref_ys, ref_xs = np.where(ref_fg)
    if len(ref_xs) == 0:
        return None
    step_pt = max(1, len(ref_xs) // 480)
    s_xs = ref_xs[::step_pt].astype(np.float32) + 0.5
    s_ys = ref_ys[::step_pt].astype(np.float32) + 0.5
    s_rgb = ref_rgba[ref_ys[::step_pt], ref_xs[::step_pt], :3].astype(np.float32)

    pad_rf = np.pad(ref_fg, 2, mode="constant", constant_values=False)
    dil = (
        pad_rf[:-4, 2:-2]
        | pad_rf[4:, 2:-2]
        | pad_rf[2:-2, :-4]
        | pad_rf[2:-2, 4:]
        | pad_rf[1:-3, 1:-3]
        | pad_rf[3:-1, 3:-1]
    )
    out_ring = dil & (~ref_fg)
    oy_pts, ox_pts = np.where(out_ring)
    step_bg = max(1, len(ox_pts) // 200)
    b_xs = ox_pts[::step_bg].astype(np.float32) + 0.5
    b_ys = oy_pts[::step_bg].astype(np.float32) + 0.5
    return {
        "s_xs": s_xs,
        "s_ys": s_ys,
        "s_rgb": s_rgb,
        "b_xs": b_xs,
        "b_ys": b_ys,
        "r_x0": float(ref_xs.min()),
        "r_x1": float(ref_xs.max()),
        "r_y0": float(ref_ys.min()),
        "r_y1": float(ref_ys.max()),
        "r_w": float(ref_xs.max() - ref_xs.min() + 1),
        "r_h": float(ref_ys.max() - ref_ys.min() + 1),
    }


def _eval_origin_score(
    frame_rgb: np.ndarray,
    fg_mask: np.ndarray,
    bg_mask: np.ndarray,
    samples: Dict,
    scale: float,
    ox: float,
    oy: float,
) -> float:
    fh, fw = frame_rgb.shape[:2]
    sc = float(scale)
    vx = np.clip(np.round(ox + samples["s_xs"] * sc).astype(np.int32), 0, fw - 1)
    vy = np.clip(np.round(oy + samples["s_ys"] * sc).astype(np.int32), 0, fh - 1)
    fg_hit = fg_mask[vy, vx]
    rgb_err = np.mean(np.abs(frame_rgb[vy, vx].astype(np.float32) - samples["s_rgb"]), axis=1)
    fg_score = float(np.mean(np.where(fg_hit, 1.0 - np.clip(rgb_err / 180.0, 0.0, 1.0), -0.8)))

    b_xs = samples["b_xs"]
    if len(b_xs) > 0:
        bvx = np.clip(np.round(ox + b_xs * sc).astype(np.int32), 0, fw - 1)
        bvy = np.clip(np.round(oy + samples["b_ys"] * sc).astype(np.int32), 0, fh - 1)
        bg_score = float(np.mean(bg_mask[bvy, bvx]))
    else:
        bg_score = 1.0
    return fg_score + 0.45 * bg_score


def auto_detect_scale_and_origin(
    frame_rgb: np.ndarray,
    bg_mask: np.ndarray,
    ref_rgba: np.ndarray,
    min_scale: float = 2.0,
    max_scale: float = 24.0,
) -> Tuple[float, float, float, Dict]:
    """
    Automatically estimate the video pixel-art scale `scale` (including fractional Veo
    rescaling like 12.31x on 1080x1920) and exact grid origin `(ox, oy)` by matching
    frame 0 against `ref_rgba` via silhouette extent + coarse-to-fine template & grid-edge
    correlation.
    Returns `(scale, ox, oy, debug_info)`.
    """
    fh, fw = frame_rgb.shape[:2]
    fg_mask = ~bg_mask
    samples = _prepare_ref_match_samples(ref_rgba)
    f_ys, f_xs = np.where(fg_mask)
    if samples is None or len(f_xs) == 0:
        rh, rw = ref_rgba.shape[:2]
        sc = float(max(min_scale, min(max_scale, fh / max(1, rh))))
        return sc, (fw - rw * sc) * 0.5, (fh - rh * sc) * 0.5, {"method": "fallback"}

    # Clean noisy corner speckles via 1st..99.5th percentile / largest bbox check
    fx0, fx1 = float(f_xs.min()), float(f_xs.max())
    fy0, fy1 = float(f_ys.min()), float(f_ys.max())
    f_w = fx1 - fx0 + 1.0
    f_h = fy1 - fy0 + 1.0
    f_cx = 0.5 * (fx0 + fx1)
    f_cy = 0.5 * (fy0 + fy1)

    r_cx = 0.5 * (samples["r_x0"] + samples["r_x1"])
    r_cy = 0.5 * (samples["r_y0"] + samples["r_y1"])

    sc_h = f_h / max(1.0, samples["r_h"])
    sc_w = f_w / max(1.0, samples["r_w"])
    # Prefer height-based estimate (robust even if tail/arms slightly shift width) unless wildly off
    if 0.85 <= (sc_w / max(1e-6, sc_h)) <= 1.18:
        sc_init = 0.65 * sc_h + 0.35 * sc_w
    else:
        sc_init = sc_h
    sc_init = float(max(min_scale, min(max_scale, sc_init)))

    # Precompute 1D gradient profiles inside foreground bbox for periodic grid-edge scoring
    gx_x0 = max(0, int(fx0) - 8)
    gx_x1 = min(fw, int(fx1) + 8)
    gy_y0 = max(0, int(fy0) - 8)
    gy_y1 = min(fh, int(fy1) + 8)
    patch = frame_rgb[gy_y0:gy_y1, gx_x0:gx_x1].astype(np.float32)
    gx_prof = np.abs(np.diff(patch, axis=1)).mean(axis=(0, 2)) if patch.shape[1] > 4 else np.zeros(1)
    gy_prof = np.abs(np.diff(patch, axis=0)).mean(axis=(1, 2)) if patch.shape[0] > 4 else np.zeros(1)
    gx_mean = float(np.mean(gx_prof)) + 1e-6
    gy_mean = float(np.mean(gy_prof)) + 1e-6

    def edge_contrast_bonus(sc: float, ox: float, oy: float) -> float:
        if sc < 2.5 or len(gx_prof) < sc * 2 or len(gy_prof) < sc * 2:
            return 0.0
        k0x = int(np.ceil((gx_x0 + 1 - ox) / sc))
        k1x = int(np.floor((gx_x1 - 2 - ox) / sc))
        k0y = int(np.ceil((gy_y0 + 1 - oy) / sc))
        k1y = int(np.floor((gy_y1 - 2 - oy) / sc))
        if k1x <= k0x or k1y <= k0y:
            return 0.0
        ix = np.round(ox + np.arange(k0x, k1x + 1) * sc - 0.5).astype(np.int32) - gx_x0
        iy = np.round(oy + np.arange(k0y, k1y + 1) * sc - 0.5).astype(np.int32) - gy_y0
        ix = ix[(ix >= 0) & (ix < len(gx_prof))]
        iy = iy[(iy >= 0) & (iy < len(gy_prof))]
        if len(ix) == 0 or len(iy) == 0:
            return 0.0
        cx = float(np.mean(gx_prof[ix])) / gx_mean
        cy = float(np.mean(gy_prof[iy])) / gy_mean
        return 0.08 * min(4.0, 0.5 * (cx + cy))

    def score_scale(sc: float) -> Tuple[float, float, float]:
        # Center & baseline aligned initial origin for candidate scale `sc`
        ox0 = f_cx - (r_cx + 0.5) * sc
        oy0 = (fy1 + 1.0) - (samples["r_y1"] + 1.0) * sc
        best_s = -1e9
        best_xy = (ox0, oy0)
        # Small 2D offset search around initial origin
        for dy in (-2.0, -1.0, 0.0, 1.0, 2.0):
            for dx in (-2.0, -1.0, 0.0, 1.0, 2.0):
                val = _eval_origin_score(frame_rgb, fg_mask, bg_mask, samples, sc, ox0 + dx, oy0 + dy)
                if val > best_s:
                    best_s = val
                    best_xy = (ox0 + dx, oy0 + dy)
        total = best_s + edge_contrast_bonus(sc, best_xy[0], best_xy[1])
        return total, best_xy[0], best_xy[1]

    # Coarse scale search around sc_init (+-6%, ~25 steps)
    lo_c = max(min_scale, sc_init * 0.94)
    hi_c = min(max_scale, sc_init * 1.06)
    best_total, best_sc, best_ox, best_oy = -1e9, sc_init, 0.0, 0.0
    for sc in np.linspace(lo_c, hi_c, 25):
        tot, ox, oy = score_scale(float(sc))
        if tot > best_total:
            best_total, best_sc, best_ox, best_oy = tot, float(sc), ox, oy

    # Fine scale search around best_sc (+-0.12, step ~0.01)
    lo_f = max(min_scale, best_sc - 0.12)
    hi_f = min(max_scale, best_sc + 0.12)
    for sc in np.linspace(lo_f, hi_f, 25):
        tot, ox, oy = score_scale(float(sc))
        if tot > best_total:
            best_total, best_sc, best_ox, best_oy = tot, float(sc), ox, oy

    # Final origin & subpixel grid-boundary snap at the solved scale
    ox_final, oy_final = locate_known_grid_origin(
        frame_rgb,
        bg_mask=bg_mask,
        ref_rgba=ref_rgba,
        scale=best_sc,
        anchor_origin=(best_ox, best_oy),
        search_px=max(4, int(round(best_sc * 0.8))),
    )
    info = {
        "method": "auto_template_and_grid",
        "sc_init_h": round(sc_h, 4),
        "sc_init_w": round(sc_w, 4),
        "detected_scale": round(best_sc, 4),
        "match_score": round(best_total, 4),
    }
    return best_sc, ox_final, oy_final, info


def locate_known_grid_origin(
    frame_rgb: np.ndarray,
    bg_mask: np.ndarray,
    ref_rgba: np.ndarray,
    scale: float,
    prev_origin: Optional[Tuple[float, float]] = None,
    anchor_origin: Optional[Tuple[float, float]] = None,
    search_px: Optional[int] = None,
) -> Tuple[float, float]:
    """
    Locate exact grid origin `(ox, oy)` assuming known cell size `scale`.
    Bounds fixed-camera micro-drift around `anchor_origin` (frame 0) and snaps subpixel
    phase onto strongest grid-boundary gradient lines.
    """
    fh, fw = frame_rgb.shape[:2]
    rh, rw = ref_rgba.shape[:2]
    sc = float(scale)

    fg_mask = ~bg_mask
    samples = _prepare_ref_match_samples(ref_rgba)
    if samples is None:
        return (fw - rw * sc) * 0.5, (fh - rh * sc) * 0.5

    if anchor_origin is not None:
        init_ox, init_oy = float(anchor_origin[0]), float(anchor_origin[1])
        rad = int(search_px if search_px is not None else max(6, int(round(sc * 2.5))))
    elif prev_origin is not None:
        init_ox, init_oy = float(prev_origin[0]), float(prev_origin[1])
        rad = int(search_px if search_px is not None else max(6, int(round(sc * 2.0))))
    else:
        f_ys, f_xs = np.where(fg_mask)
        if len(f_xs) > 0:
            f_cx = 0.5 * (float(f_xs.min()) + float(f_xs.max()))
            f_bot = float(f_ys.max())
            r_cx = 0.5 * (samples["r_x0"] + samples["r_x1"])
            init_ox = f_cx - (r_cx + 0.5) * sc
            init_oy = (f_bot + 1.0) - (samples["r_y1"] + 1.0) * sc
        else:
            init_ox = (fw - rw * sc) * 0.5
            init_oy = (fh - rh * sc) * 0.5
        rad = int(search_px if search_px is not None else max(8, int(round(sc * 3.0))))

    best_ox, best_oy = init_ox, init_oy
    best_sc = _eval_origin_score(frame_rgb, fg_mask, bg_mask, samples, sc, best_ox, best_oy)
    coarse_step = 2 if rad >= 6 else 1
    for dy in range(-rad, rad + 1, coarse_step):
        for dx in range(-rad, rad + 1, coarse_step):
            cand = _eval_origin_score(frame_rgb, fg_mask, bg_mask, samples, sc, init_ox + dx, init_oy + dy)
            if cand > best_sc:
                best_sc = cand
                best_ox, best_oy = init_ox + dx, init_oy + dy

    fine_base_x, fine_base_y = best_ox, best_oy
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            cand = _eval_origin_score(frame_rgb, fg_mask, bg_mask, samples, sc, fine_base_x + dx, fine_base_y + dy)
            if cand > best_sc:
                best_sc = cand
                best_ox, best_oy = fine_base_x + dx, fine_base_y + dy

    # Subpixel phase snap onto strongest known-scale grid edges
    f_ys, f_xs = np.where(fg_mask)
    if len(f_xs) > 0 and sc >= 3.0:
        x0 = max(0, int(f_xs.min()) - int(sc))
        x1 = min(fw, int(f_xs.max()) + int(sc))
        y0 = max(0, int(f_ys.min()) - int(sc))
        y1 = min(fh, int(f_ys.max()) + int(sc))
        patch = frame_rgb[y0:y1, x0:x1].astype(np.float32)
        if patch.shape[1] > sc * 2 and patch.shape[0] > sc * 2:
            gx = np.abs(np.diff(patch, axis=1)).mean(axis=(0, 2))
            gy = np.abs(np.diff(patch, axis=0)).mean(axis=(1, 2))
            max_snap = max(1, int(round(sc * 0.35)))
            best_sx, best_ex = best_ox, -1.0
            for d in np.linspace(-max_snap, max_snap, max_snap * 4 + 1):
                cand_ox = best_ox + float(d)
                k0 = int(np.ceil((x0 + 1 - cand_ox) / sc))
                k1 = int(np.floor((x1 - 2 - cand_ox) / sc))
                if k1 <= k0:
                    continue
                idxs = np.round(cand_ox + np.arange(k0, k1 + 1) * sc - 0.5).astype(np.int32) - x0
                idxs = idxs[(idxs >= 0) & (idxs < len(gx))]
                if len(idxs) == 0:
                    continue
                e = float(np.mean(gx[idxs]))
                if e > best_ex:
                    best_ex = e
                    best_sx = cand_ox
            best_sy, best_ey = best_oy, -1.0
            for d in np.linspace(-max_snap, max_snap, max_snap * 4 + 1):
                cand_oy = best_oy + float(d)
                k0 = int(np.ceil((y0 + 1 - cand_oy) / sc))
                k1 = int(np.floor((y1 - 2 - cand_oy) / sc))
                if k1 <= k0:
                    continue
                idxs = np.round(cand_oy + np.arange(k0, k1 + 1) * sc - 0.5).astype(np.int32) - y0
                idxs = idxs[(idxs >= 0) & (idxs < len(gy))]
                if len(idxs) == 0:
                    continue
                e = float(np.mean(gy[idxs]))
                if e > best_ey:
                    best_ey = e
                    best_sy = cand_oy
            if _eval_origin_score(frame_rgb, fg_mask, bg_mask, samples, sc, best_sx, best_sy) >= best_sc - 0.08:
                best_ox, best_oy = best_sx, best_sy

    return float(best_ox), float(best_oy)


def sample_known_grid_frame(
    frame_rgb: np.ndarray,
    bg_mask: np.ndarray,
    origin_xy: Tuple[float, float],
    native_wh: Tuple[int, int],
    scale: float,
    bg_rgb: Optional[Tuple[int, int, int]] = None,
    return_cell_std: bool = False,
):
    """
    Sample a video frame onto native grid `(native_w, native_h)` at `(ox, oy)` with pitch `scale`,
    using inner-core [25%..75%] mode/median RGB and 1px edge anti-spill suppression.
    If `return_cell_std=True`, also returns `(nh, nw)` float32 per-cell inner-core RGB std
    (used to flag blurry/mushy video blobs such as fast-moving tails or sleeves).
    """
    fh, fw = frame_rgb.shape[:2]
    nw, nh = int(native_wh[0]), int(native_wh[1])
    ox, oy = float(origin_xy[0]), float(origin_xy[1])
    sc = float(scale)

    out = np.zeros((nh, nw, 4), dtype=np.uint8)
    cell_std = np.zeros((nh, nw), dtype=np.float32)
    fg_mask = ~bg_mask

    for iy in range(nh):
        ya = int(round(oy + iy * sc))
        yb = int(round(oy + (iy + 1) * sc))
        ch = yb - ya
        my = max(1, ch // 4) if ch >= 4 else 0
        cy0 = max(0, ya + my)
        cy1 = min(fh, max(cy0 + 1, yb - my))
        if cy0 >= fh or cy1 <= 0 or cy0 >= cy1:
            continue
        for ix in range(nw):
            xa = int(round(ox + ix * sc))
            xb = int(round(ox + (ix + 1) * sc))
            cw = xb - xa
            mx = max(1, cw // 4) if cw >= 4 else 0
            cx0 = max(0, xa + mx)
            cx1 = min(fw, max(cx0 + 1, xb - mx))
            if cx0 >= fw or cx1 <= 0 or cx0 >= cx1:
                continue

            sub_fg = fg_mask[cy0:cy1, cx0:cx1]
            fg_frac = float(np.mean(sub_fg))
            if fg_frac < 0.50:
                continue

            patch = frame_rgb[cy0:cy1, cx0:cx1][sub_fg]
            if len(patch) >= 2:
                cell_std[iy, ix] = float(np.mean(np.std(patch.astype(np.float32), axis=0)))
            if len(patch) >= 4:
                q = (patch // 8).astype(np.int32)
                keys = q[:, 0] * 1024 + q[:, 1] * 32 + q[:, 2]
                vals, cnts = np.unique(keys, return_counts=True)
                top_i = int(np.argmax(cnts))
                if cnts[top_i] >= 0.45 * len(patch):
                    sel = patch[keys == vals[top_i]]
                    color = np.median(sel, axis=0)
                else:
                    color = np.median(patch, axis=0)
            else:
                color = np.median(patch, axis=0)
            out[iy, ix, :3] = np.round(color).astype(np.uint8)
            out[iy, ix, 3] = 255

    out = despill_native_edge(out, bg_rgb)
    if return_cell_std:
        return out, cell_std
    return out


def detect_blurry_blob_hints(
    cell_std: np.ndarray,
    alpha_mask: np.ndarray,
    std_thresh: float = 20.0,
) -> Tuple[List[Dict], List[Tuple[int, int]]]:
    """
    Detect blurry/mushy video patches (high inner-cell RGB variance indicating sub-grid blur
    or Veo smear, commonly on tails, hands, or fast-moving sleeves).
    Returns `(zone_hints, blurry_coords)` for timing.json + editor uncertain overlay.
    """
    nh, nw = cell_std.shape
    blurry = alpha_mask & (cell_std >= float(std_thresh))
    ys, xs = np.where(blurry)
    coords = [(int(x), int(y)) for y, x in zip(ys, xs)]
    if len(coords) < 4:
        return [], coords

    # Bucket blurry pixels into semantic sprite zones so editor hints read naturally
    zones = {
        "arms_upper": (0.0, 0.42, 0.0, 1.0),
        "face_head": (0.12, 0.48, 0.25, 0.75),
        "torso_skirt": (0.45, 0.80, 0.18, 0.72),
        "tail_right": (0.62, 0.92, 0.65, 1.0),
        "legs_shoes": (0.80, 1.0, 0.20, 0.80),
    }
    hints: List[Dict] = []
    for zname, (ry0, ry1, rx0, rx1) in zones.items():
        pts = [
            (x, y)
            for (x, y) in coords
            if (ry0 * nh <= y <= ry1 * nh) and (rx0 * nw <= x <= rx1 * nw)
        ]
        if len(pts) >= 4:
            pxs = [p[0] for p in pts]
            pys = [p[1] for p in pts]
            hints.append(
                {
                    "zone": zname,
                    "px_count": len(pts),
                    "bbox": [min(pxs), min(pys), max(pxs), max(pys)],
                    "mean_std": round(float(np.mean([cell_std[y, x] for x, y in pts])), 1),
                }
            )
    hints.sort(key=lambda h: -h["px_count"])
    return hints, coords


def compute_pose_distance(a_rgba: np.ndarray, b_rgba: np.ndarray) -> float:
    """Pose dissimilarity in [0, 1] combining silhouette XOR and interior color change."""
    aa = a_rgba[..., 3] > 0
    ab = b_rgba[..., 3] > 0
    union = aa | ab
    n_u = int(np.sum(union))
    if n_u == 0:
        return 0.0
    sil_xor = float(np.sum(aa ^ ab)) / float(n_u)

    inter = aa & ab
    n_i = int(np.sum(inter))
    if n_i > 0:
        diff = np.abs(a_rgba[inter, :3].astype(np.int16) - b_rgba[inter, :3].astype(np.int16))
        col_chg = float(np.mean(np.max(diff, axis=1) >= 26))
    else:
        col_chg = 1.0
    return 0.65 * sil_xor + 0.35 * col_chg


def select_keyframes(
    frames_rgba: Sequence[np.ndarray],
    fps: float,
    num_keys: Optional[int] = None,
    min_ms: int = 200,
    max_ms: int = 400,
) -> Tuple[List[int], List[Dict]]:
    """
    Select 2-8 representative keyframes (default auto 3-5; explicit --keys allows 6-8+)
    based on pose/silhouette displacement, and assign authentic desktop-pet durations.
    """
    n = len(frames_rgba)
    if n == 0:
        return [], []
    if n == 1:
        return [0], [{"key_idx": 0, "frame_idx": 0, "t_ms": 0, "raw_ms": max(min_ms, int(round(1000.0 / fps))), "ms": min_ms, "pose_diff_from_start": 0.0}]

    step_d = [0.0]
    for i in range(1, n):
        step_d.append(compute_pose_distance(frames_rgba[i - 1], frames_rgba[i]))
    clean_step = [d if d >= 0.008 else 0.0 for d in step_d]
    cum_arc = np.cumsum(clean_step)
    total_arc = float(cum_arc[-1])

    from_start = [compute_pose_distance(frames_rgba[0], frames_rgba[i]) for i in range(n)]
    peak_idx = int(np.argmax(from_start))

    if num_keys is not None:
        k_target = max(1, min(int(num_keys), n))
    else:
        if total_arc < 0.03:
            k_target = min(2, n)
        elif total_arc < 0.14:
            k_target = min(3, n)
        elif total_arc < 0.32:
            k_target = min(4, n)
        else:
            k_target = min(5, n)

    if k_target == 1:
        chosen = [0]
    elif k_target == 2:
        chosen = sorted({0, peak_idx if peak_idx > 0 else n - 1})
    else:
        anchors = [0]
        if peak_idx not in anchors:
            anchors.append(peak_idx)
        if (n - 1) not in anchors and compute_pose_distance(frames_rgba[peak_idx], frames_rgba[n - 1]) >= 0.025:
            anchors.append(n - 1)

        chosen_set = set(anchors)
        while len(chosen_set) < k_target:
            best_i = None
            best_val = -1.0
            for i in range(n):
                if i in chosen_set:
                    continue
                min_pose = min(compute_pose_distance(frames_rgba[i], frames_rgba[c]) for c in chosen_set)
                min_time = min(abs(i - c) for c in chosen_set) / float(max(1, n))
                score = min_pose + 0.18 * min_time
                if score > best_val:
                    best_val = score
                    best_i = i
            if best_i is None:
                break
            chosen_set.add(best_i)
        chosen = sorted(chosen_set)

    spans: List[Tuple[int, int]] = []
    for j, idx in enumerate(chosen):
        lo = 0 if j == 0 else (chosen[j - 1] + idx) // 2 + 1
        hi = (n - 1) if j == len(chosen) - 1 else (idx + chosen[j + 1]) // 2
        spans.append((lo, max(lo, hi)))

    raw_ms_list = [max(33, int(round((hi - lo + 1) * 1000.0 / max(1.0, fps)))) for lo, hi in spans]
    r_min, r_max = min(raw_ms_list), max(raw_ms_list)
    meta: List[Dict] = []
    for j, idx in enumerate(chosen):
        raw_ms = raw_ms_list[j]
        if r_max == r_min:
            sug_ms = int(round(0.5 * (min_ms + max_ms)))
        else:
            frac = (raw_ms - r_min) / float(r_max - r_min)
            sug_ms = int(round(min_ms + frac * (max_ms - min_ms)))
        sug_ms = max(min_ms, min(max_ms, int(round(sug_ms / 10.0) * 10)))
        meta.append(
            {
                "key_idx": j,
                "frame_idx": int(idx),
                "t_ms": int(round(idx * 1000.0 / max(1.0, fps))),
                "span_frames": [int(spans[j][0]), int(spans[j][1])],
                "raw_ms": int(raw_ms),
                "ms": int(sug_ms),
                "pose_diff_from_start": round(float(from_start[idx]), 4),
            }
        )
    return chosen, meta


def apply_steady_lock(
    frame_rgba: np.ndarray,
    ref_rgba: np.ndarray,
    rgb_thresh: float = 26.0,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """Lock pixels/regions that barely changed relative to `ref_rgba` directly to `ref_rgba`."""
    if frame_rgba.shape != ref_rgba.shape:
        return frame_rgba.copy(), {"locked_px": 0, "fg_px": int(np.sum(frame_rgba[..., 3] > 0)), "locked_pct": 0.0}

    fa = frame_rgba[..., 3] > 0
    ra = ref_rgba[..., 3] > 0
    both_fg = fa & ra
    both_bg = (~fa) & (~ra)

    same_alpha = (fa == ra)
    pad_sa = np.pad(same_alpha.astype(np.int8), 1, mode="constant", constant_values=1)
    nb_same = (
        pad_sa[:-2, :-2] + pad_sa[:-2, 1:-1] + pad_sa[:-2, 2:]
        + pad_sa[1:-1, :-2] + pad_sa[1:-1, 1:-1] + pad_sa[1:-1, 2:]
        + pad_sa[2:, :-2] + pad_sa[2:, 1:-1] + pad_sa[2:, 2:]
    )
    sil_stable = nb_same >= 7

    diff = np.sqrt(
        np.sum((frame_rgba[..., :3].astype(np.float32) - ref_rgba[..., :3].astype(np.float32)) ** 2, axis=2)
    )
    diff_fg = np.where(both_fg, diff, 0.0)
    w_fg = both_fg.astype(np.float32)
    pad_d = np.pad(diff_fg, 1, mode="constant", constant_values=0.0)
    pad_w = np.pad(w_fg, 1, mode="constant", constant_values=0.0)
    sum_d = (
        pad_d[:-2, :-2] + pad_d[:-2, 1:-1] + pad_d[:-2, 2:]
        + pad_d[1:-1, :-2] + pad_d[1:-1, 1:-1] + pad_d[1:-1, 2:]
        + pad_d[2:, :-2] + pad_d[2:, 1:-1] + pad_d[2:, 2:]
    )
    sum_w = (
        pad_w[:-2, :-2] + pad_w[:-2, 1:-1] + pad_w[:-2, 2:]
        + pad_w[1:-1, :-2] + pad_w[1:-1, 1:-1] + pad_w[1:-1, 2:]
        + pad_w[2:, :-2] + pad_w[2:, 1:-1] + pad_w[2:, 2:]
    )
    local_mean_d = sum_d / np.maximum(1.0, sum_w)

    lock_fg = both_fg & sil_stable & (diff <= float(rgb_thresh)) & (local_mean_d <= float(rgb_thresh) * 1.15)
    out = frame_rgba.copy()
    out[lock_fg] = ref_rgba[lock_fg]
    out[both_bg & sil_stable] = (0, 0, 0, 0)

    fg_cnt = int(np.sum(out[..., 3] > 0))
    locked_cnt = int(np.sum(lock_fg))
    pct = 100.0 * locked_cnt / max(1, fg_cnt)
    return out, {"locked_px": locked_cnt, "fg_px": fg_cnt, "locked_pct": round(pct, 1)}


def _estimate_head_shift(frame_rgba: np.ndarray, ref_rgba: np.ndarray) -> Tuple[int, int]:
    """Estimate integer (dx, dy) shift of the character's head region relative to ref_rgba."""
    h, w = ref_rgba.shape[:2]
    y0, y1 = int(h * 0.10), int(h * 0.48)
    x0, x1 = int(w * 0.20), int(w * 0.80)
    ref_crop = ref_rgba[y0:y1, x0:x1]
    ref_m = ref_crop[..., 3] > 0
    if int(np.sum(ref_m)) < 20:
        return 0, 0
    ref_rgb = ref_crop[..., :3].astype(np.float32)

    best_shift = (0, 0)
    best_err = 1e9
    for dy in range(-6, 7):
        fy0, fy1 = y0 + dy, y1 + dy
        if fy0 < 0 or fy1 > h:
            continue
        for dx in range(-5, 6):
            fx0, fx1 = x0 + dx, x1 + dx
            if fx0 < 0 or fx1 > w:
                continue
            sub = frame_rgba[fy0:fy1, fx0:fx1]
            sub_m = sub[..., 3] > 0
            inter = ref_m & sub_m
            if int(np.sum(inter)) < 0.5 * int(np.sum(ref_m)):
                continue
            err = float(np.mean(np.abs(sub[inter, :3].astype(np.float32) - ref_rgb[inter])))
            err += 0.2 * (abs(dx) + abs(dy))
            if err < best_err:
                best_err = err
                best_shift = (dx, dy)
    return best_shift


def resolve_puppet_src_dir(puppet_src: Optional[Path]) -> Optional[Path]:
    """Locate puppet parts directory, falling back to main repo read-only source if needed."""
    cands: List[Path] = []
    if puppet_src is not None:
        cands.append(puppet_src)
    repo_root = Path(__file__).resolve().parents[3]
    cands.append(repo_root / "art" / "source" / "puppet")
    cands.append(Path("G:/hz/codes/agy-mascot/art/source/puppet"))
    for c in cands:
        if (c / "parts").is_dir():
            return c
    return None


def apply_face_parts_overlay(
    frame_rgba: np.ndarray,
    ref_rgba: np.ndarray,
    face_parts: Dict[str, str],
    rig_path: Path,
    puppet_src: Optional[Path] = None,
) -> Tuple[np.ndarray, Tuple[int, int]]:
    """Composite crisp native puppet face parts onto `frame_rgba` using rig.json anchors."""
    if not face_parts:
        return frame_rgba.copy(), (0, 0)
    if not rig_path.exists():
        raise FileNotFoundError(f"rig.json not found for --face-parts: {rig_path}")
    src_root = resolve_puppet_src_dir(puppet_src)
    if src_root is None:
        raise FileNotFoundError("Could not locate puppet parts directory (pass --puppet-src)")

    rig = json.loads(rig_path.read_text(encoding="utf-8"))
    parts_meta = rig.get("parts", {})
    hdx, hdy = _estimate_head_shift(frame_rgba, ref_rgba)

    rig_w = int(rig.get("canvas", {}).get("w", ref_rgba.shape[1]))
    rig_h = int(rig.get("canvas", {}).get("h", ref_rgba.shape[0]))
    fh, fw = frame_rgba.shape[:2]
    ox_canvas = (fw - rig_w) // 2
    oy_canvas = fh - rig_h

    canvas = Image.fromarray(frame_rgba.copy()).convert("RGBA")
    for slot in ("eyes", "mouth", "blush", "ears", "tail"):
        if slot not in face_parts:
            continue
        pname = face_parts[slot]
        key = f"{slot}/{pname}"
        if key not in parts_meta:
            raise ValueError(f"Part {key!r} not found in {rig_path}")
        part_file = src_root / "parts" / slot / f"{pname}.png"
        if not part_file.exists():
            raise FileNotFoundError(f"Part PNG not found: {part_file}")
        ax, ay = parts_meta[key]["anchor"]
        part_im = Image.open(part_file).convert("RGBA")
        px = int(ax) + ox_canvas + hdx
        py = int(ay) + oy_canvas + hdy
        canvas.alpha_composite(part_im, (px, py))

    return np.array(canvas, dtype=np.uint8), (hdx, hdy)


def _is_dark_outline_rgb(rgb: np.ndarray) -> np.ndarray:
    lum = (
        rgb[..., 0].astype(np.int16) * 3
        + rgb[..., 1].astype(np.int16) * 6
        + rgb[..., 2].astype(np.int16)
    ) // 10
    return lum < 82


def count_and_complete_outer_outline(
    rgba: np.ndarray,
    outline_rgb: Tuple[int, int, int] = INK_RGB,
    complete: bool = True,
) -> Tuple[np.ndarray, int, int]:
    """Audit 1px outer silhouette outline continuity and optionally repair broken outline gaps."""
    out = rgba.copy()
    alpha = out[..., 3] > 0
    if not np.any(alpha):
        return out, 0, 0

    pad_a = np.pad(alpha, 1, mode="constant", constant_values=False)
    erode4 = alpha & pad_a[:-2, 1:-1] & pad_a[2:, 1:-1] & pad_a[1:-1, :-2] & pad_a[1:-1, 2:]
    outer_rim = alpha & (~erode4)

    dark = _is_dark_outline_rgb(out[..., :3])
    r_c = out[..., 0].astype(np.int16)
    g_c = out[..., 1].astype(np.int16)
    b_c = out[..., 2].astype(np.int16)
    is_star_accent = ((b_c > r_c + 45) & (g_c > 140)) | ((r_c > 220) & (g_c > 190) & (b_c < 150))
    breaks_mask = outer_rim & (~dark) & (~is_star_accent)
    breaks_before = int(np.sum(breaks_mask))

    if complete and breaks_before > 0:
        out[breaks_mask, :3] = np.array(outline_rgb, dtype=np.uint8)
        out[breaks_mask, 3] = 255

    dark_after = _is_dark_outline_rgb(out[..., :3])
    breaks_after = int(np.sum(outer_rim & (~dark_after) & (~is_star_accent)))
    return out, breaks_before, breaks_after


def press_spurious_new_colors(
    rgba: np.ndarray,
    ref_pal: np.ndarray,
    max_new_colors: int = 2,
    min_keep_px: int = 10,
) -> Tuple[np.ndarray, List[Tuple[int, int, int]]]:
    """
    Press spurious video-compression mud colors (low-saturation grey/brown fringe tones
    or tiny stray clusters) back onto `ref_pal`, keeping at most `max_new_colors` genuine
    distinct colors (e.g. pink yawn mouth interior) with >= `min_keep_px` pixels.
    """
    out = rgba.copy()
    mask = out[..., 3] > 0
    if not np.any(mask):
        return out, []

    pal_u8 = np.asarray(ref_pal, dtype=np.uint8)
    ref_set = set(map(tuple, pal_u8.tolist()))
    pix = out[mask, :3]
    ucols, ucnts = np.unique(pix, axis=0, return_counts=True)

    # Identify candidate non-ref colors that are genuinely saturated & large enough to keep
    keep_new: List[Tuple[int, int, int]] = []
    cands = []
    for c, cnt in zip(ucols.tolist(), ucnts.tolist()):
        ct = (int(c[0]), int(c[1]), int(c[2]))
        if ct in ref_set:
            continue
        chroma = max(ct) - min(ct)
        # Spurious Veo mud colors are low-chroma greys/browns or tiny clusters
        if int(cnt) >= min_keep_px and chroma >= 38:
            cands.append((int(cnt), ct))
    cands.sort(reverse=True)
    for _, ct in cands[:max_new_colors]:
        keep_new.append(ct)

    allowed = np.vstack([pal_u8, np.array(keep_new, dtype=np.uint8)]) if keep_new else pal_u8
    allowed_f = allowed.astype(np.float32)
    pix_f = pix.astype(np.float32)
    d2 = np.sum((pix_f[:, None, :] - allowed_f[None, :, :]) ** 2, axis=2)
    mapped = allowed[np.argmin(d2, axis=1)]
    out[mask, :3] = mapped

    used_set = set(map(tuple, mapped.tolist()))
    return out, sorted(used_set - ref_set)


def apply_high_conf_speckle_clean(
    rgba: np.ndarray,
    ref_pal: np.ndarray,
    min_conf: float = 0.88,
) -> Tuple[np.ndarray, int]:
    """Safely clean only ultra-high-confidence compression speckles on non-outline pixels."""
    rep = detect_speckles(rgba, ref_palette=ref_pal)
    out = rgba.copy()
    cleaned = 0
    for it in rep["items"]:
        if float(it["confidence"]) >= float(min_conf):
            hx = it["suggested_hex"].lstrip("#")
            out[int(it["y"]), int(it["x"]), :3] = (
                int(hx[0:2], 16),
                int(hx[2:4], 16),
                int(hx[4:6], 16),
            )
            cleaned += 1
    return out, cleaned


def evaluate_height_deviation(
    sprite_rgba: np.ndarray,
    ref_rgba: np.ndarray,
    max_diff: int = 1,
) -> Dict:
    """Compare sprite's top/bottom height landmarks against `ref_rgba`."""
    ref_im = Image.fromarray(ref_rgba)
    sp_im = Image.fromarray(sprite_rgba)
    ref_ext = measure_view_extents(ref_im)
    sp_ext = measure_view_extents(sp_im)

    h_off = sprite_rgba.shape[0] - ref_rgba.shape[0]
    ahoge_diff = abs((sp_ext["ahoge_top"] - h_off) - ref_ext["ahoge_top"])
    shoe_diff = abs((sp_ext["shoe_bottom"] - h_off) - ref_ext["shoe_bottom"])
    height_diff = abs(sp_ext["bbox_h"] - ref_ext["bbox_h"])
    max_dev = max(ahoge_diff, shoe_diff)
    warn = None
    if max_dev > max_diff or height_diff > max_diff:
        warn = (
            f"height-line deviation >{max_diff}px: "
            f"top_diff={ahoge_diff}px, baseline_diff={shoe_diff}px, bbox_h={sp_ext['bbox_h']} vs ref {ref_ext['bbox_h']}"
        )
    return {
        "ref_bbox_h": ref_ext["bbox_h"],
        "bbox_h": sp_ext["bbox_h"],
        "top_diff_px": int(ahoge_diff),
        "baseline_diff_px": int(shoe_diff),
        "height_diff_px": int(height_diff),
        "within_1px": bool(max_dev <= max_diff and height_diff <= max_diff),
        "warning": warn,
    }


def _load_font(sz: int = 13) -> ImageFont.ImageFont:
    for fp in ("C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/consola.ttf", "DejaVuSansMono.ttf"):
        try:
            return ImageFont.truetype(fp, sz)
        except Exception:
            pass
    return ImageFont.load_default()


def _checkerboard(w: int, h: int, cell: int = 16) -> Image.Image:
    yy, xx = np.indices((h, w))
    cb = ((xx // cell) + (yy // cell)) % 2 == 0
    arr = np.empty((h, w, 3), dtype=np.uint8)
    arr[cb] = (232, 232, 240)
    arr[~cb] = (206, 206, 218)
    return Image.fromarray(arr)


def render_clip_comparison_sheet(
    rows: Sequence[Dict],
    out_path: Path,
    scale: int = 8,
    title: str = "from-clip 8x Comparison",
) -> Path:
    """
    Render an 8x 3-column comparison sheet for every extracted keyframe:
      Col 1: Original video frame crop
      Col 2: Video Reference (`ref/key-XX.png`, raw pixelized) @ scale
      Col 3: Style-Locked Final (`final/key-XX.png`, editable) @ scale
    """
    if not rows:
        return out_path
    nh, nw = rows[0]["cleaned_rgba"].shape[:2]
    cw = nw * scale
    ch = nh * scale
    pad = 16
    hdr_h = 48
    row_lbl_h = 34
    col_hdr_h = 28

    total_w = pad + 3 * cw + 2 * pad + pad
    total_h = hdr_h + col_hdr_h + len(rows) * (row_lbl_h + ch + pad) + pad

    cv = Image.new("RGB", (total_w, total_h), (24, 22, 36))
    dr = ImageDraw.Draw(cv)
    f_t = _load_font(18)
    f_h = _load_font(14)
    f_s = _load_font(12)

    dr.rectangle([0, 0, total_w, hdr_h], fill=(38, 30, 64))
    dr.text((14, 12), title, fill=(252, 248, 255), font=f_t)

    col_titles = [
        "1. Video Frame (原帧区域)",
        f"2. Video Ref (参考帧 ref/ @{scale}x)",
        f"3. Style-Locked Final (成品帧 final/ @{scale}x)",
    ]
    for ci, ct in enumerate(col_titles):
        cx = pad + ci * (cw + pad)
        dr.text((cx + 4, hdr_h + 6), ct, fill=(224, 216, 248), font=f_h)

    cb_bg = _checkerboard(cw, ch, cell=max(8, scale * 2))

    y = hdr_h + col_hdr_h
    for r in rows:
        m = r["meta"]
        sc = r["style"]
        shake_tag = " | SHAKE" if r.get("shake") else ""
        dr.rectangle([0, y, total_w, y + row_lbl_h - 4], fill=(42, 36, 68))
        lbl = (
            f"key-{m['key_idx']:02d} | src f{m['frame_idx']:04d} ({m['t_ms']}ms) | dur={m['ms']}ms{shake_tag} "
            f"| drift=({r['drift'][0]:+.1f},{r['drift'][1]:+.1f})px | steady={sc['steady_locked_pct']:.0f}% "
            f"| colors={sc['color_count']}(+{sc['new_colors_count']}) | speckles={sc['speckles']} "
            f"| breaks={sc['outline_breaks_before']}->{sc['outline_breaks_after']} | h_dev={sc['height_diff_px']}px "
            f"| {'PASS' if sc['check_pass'] else 'FAIL'}"
        )
        dr.text((12, y + 6), lbl, fill=(255, 240, 175) if sc["check_pass"] else (255, 130, 130), font=f_s)
        y += row_lbl_h

        vid_im = Image.fromarray(r["video_crop_rgb"]).resize((cw, ch), Image.BILINEAR)
        cv.paste(vid_im, (pad, y))

        raw_up = Image.fromarray(r["raw_rgba"]).resize((cw, ch), Image.NEAREST)
        tile2 = cb_bg.convert("RGBA")
        tile2.alpha_composite(raw_up)
        cv.paste(tile2.convert("RGB"), (pad + cw + pad, y))

        fin_up = Image.fromarray(r["cleaned_rgba"]).resize((cw, ch), Image.NEAREST)
        tile3 = cb_bg.convert("RGBA")
        tile3.alpha_composite(fin_up)
        cv.paste(tile3.convert("RGB"), (pad + 2 * (cw + pad), y))

        y += ch + pad

    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv.save(out_path)
    return out_path


def render_clip_preview_gif(
    keyframes_rgba: Sequence[np.ndarray],
    durations_ms: Sequence[int],
    out_gif: Path,
    scale: int = 8,
    bg_rgb: Tuple[int, int, int] = (242, 240, 248),
) -> Path:
    """Render an 8x nearest-neighbor animated preview GIF of the extracted keyframes."""
    if not keyframes_rgba:
        return out_gif
    frames_p: List[Image.Image] = []
    for arr in keyframes_rgba:
        h, w = arr.shape[:2]
        bg = Image.new("RGBA", (w * scale, h * scale), (*bg_rgb, 255))
        up = Image.fromarray(arr).resize((w * scale, h * scale), Image.NEAREST)
        bg.alpha_composite(up)
        frames_p.append(bg.convert("RGB").convert("P", palette=Image.ADAPTIVE, colors=64))
    out_gif.parent.mkdir(parents=True, exist_ok=True)
    frames_p[0].save(
        out_gif,
        save_all=True,
        append_images=frames_p[1:],
        duration=[int(d) for d in durations_ms],
        loop=0,
        disposal=2,
    )
    return out_gif


def _pad_to_canvas(rgba: np.ndarray, target_w: int, target_h: int, baseline_y: int) -> np.ndarray:
    """Bottom-center align `rgba` onto `(target_w, target_h)` keeping foot baseline at `baseline_y`."""
    sh, sw = rgba.shape[:2]
    if sw == target_w and sh == target_h:
        return rgba.copy()
    ys, xs = np.where(rgba[..., 3] > 0)
    if len(ys) == 0:
        return np.zeros((target_h, target_w, 4), dtype=np.uint8)
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    crop = rgba[y0:y1, x0:x1]
    ch, cw = crop.shape[:2]
    out = np.zeros((target_h, target_w, 4), dtype=np.uint8)
    ox = (target_w - cw) // 2
    oy = baseline_y - ch + 1
    sx0 = max(0, -ox)
    sy0 = max(0, -oy)
    dx0 = max(0, ox)
    dy0 = max(0, oy)
    copy_w = min(cw - sx0, target_w - dx0)
    copy_h = min(ch - sy0, target_h - dy0)
    if copy_w > 0 and copy_h > 0:
        out[dy0 : dy0 + copy_h, dx0 : dx0 + copy_w] = crop[sy0 : sy0 + copy_h, sx0 : sx0 + copy_w]
    return out


def run_from_clip(
    video_path: Path,
    ref_start_path: Path,
    out_dir: Path,
    ref_end_path: Optional[Path] = None,
    scale: Optional[float] = None,
    bg: str = "00ff00",
    bg_tol: float = 68.0,
    keys: Optional[int] = None,
    fps_override: Optional[float] = None,
    roi: Optional[Tuple[int, int, int, int]] = None,
    canvas: Optional[Tuple[int, int]] = None,
    baseline: Optional[int] = None,
    color_thresh: float = 42.0,
    max_colors: int = 48,
    max_new_colors: int = 2,
    steady_thresh: float = 26.0,
    no_steady_lock: bool = False,
    face_parts: Optional[Dict[str, str]] = None,
    face_parts_frames: str = "all",
    rig_path: Optional[Path] = None,
    puppet_src: Optional[Path] = None,
    no_outline_complete: bool = False,
    no_whites_clean: bool = False,
    no_speckle_clean: bool = False,
    no_review_set: bool = False,
    review_dir: Optional[Path] = None,
    who: str = "big",
    peak_shake: Optional[Dict] = None,
    no_peak_shake: bool = False,
    min_ms: int = 200,
    max_ms: int = 400,
    compare_scale: int = 8,
) -> Dict:
    """
    Full decoupled AI video -> pixel-art clip pipeline.
    - When `scale` is None (default), auto-detects exact pixel scale & grid phase from frame 0 + ref_start.
    - Separates video reference frames (`<out_dir>/ref/key-XX.png`) from style-locked editable final
      frames (`<out_dir>/final/key-XX.png` & `<out_dir>/key-XX.png`) and registers a standalone
      `clean-review` editor dataset (`<out_dir>/review/manifest.json`) for side-by-side manual refinement.
    """
    ref_start_raw = np.array(Image.open(ref_start_path).convert("RGBA"), dtype=np.uint8)
    ref_pal = load_palette(ref_start_path)

    if canvas is not None:
        nw, nh = int(canvas[0]), int(canvas[1])
    else:
        nw, nh = ref_start_raw.shape[1], ref_start_raw.shape[0]
        if ref_end_path is not None and ref_end_path.exists():
            re_raw = np.array(Image.open(ref_end_path).convert("RGBA"), dtype=np.uint8)
            nw = max(nw, re_raw.shape[1])
            nh = max(nh, re_raw.shape[0])
    bl = int(baseline) if baseline is not None else (nh - 1)

    ref_start = _pad_to_canvas(ref_start_raw, nw, nh, bl)
    ref_end = None
    if ref_end_path is not None and ref_end_path.exists():
        ref_end_raw = np.array(Image.open(ref_end_path).convert("RGBA"), dtype=np.uint8)
        ref_end = _pad_to_canvas(ref_end_raw, nw, nh, bl)

    bg_rgb = parse_bg_rgb(bg)
    frames_rgb, fps = decode_video_frames(video_path, fps_override=fps_override)
    if roi is not None:
        rx0, ry0, rx1, ry1 = roi
        frames_rgb = [f[ry0:ry1, rx0:rx1] for f in frames_rgb]

    # Step 1: Auto-detect scale & origin on frame 0 (or use explicit known --scale)
    bg_mask0 = build_chroma_bg_mask(frames_rgb[0], bg_rgb=bg_rgb, tol=bg_tol)
    if scale is None or float(scale) <= 0:
        eff_scale, ox0, oy0, scale_info = auto_detect_scale_and_origin(
            frames_rgb[0], bg_mask=bg_mask0, ref_rgba=ref_start
        )
        scale_mode = "auto"
    else:
        eff_scale = float(scale)
        ox0, oy0 = locate_known_grid_origin(
            frames_rgb[0], bg_mask=bg_mask0, ref_rgba=ref_start, scale=eff_scale
        )
        scale_mode = "manual"
        scale_info = {"method": "manual", "detected_scale": round(eff_scale, 4)}

    origin0 = (ox0, oy0)
    origins: List[Tuple[float, float]] = []
    quant_list: List[np.ndarray] = []
    cell_std_list: List[np.ndarray] = []

    prev_origin: Optional[Tuple[float, float]] = None
    for i, fr in enumerate(frames_rgb):
        bg_mask = bg_mask0 if i == 0 else build_chroma_bg_mask(fr, bg_rgb=bg_rgb, tol=bg_tol)
        if i == 0:
            ox, oy = origin0
        else:
            ox, oy = locate_known_grid_origin(
                fr,
                bg_mask=bg_mask,
                ref_rgba=ref_start,
                scale=eff_scale,
                prev_origin=prev_origin,
                anchor_origin=origin0,
            )
        prev_origin = (ox, oy)
        origins.append((ox, oy))

        nat_rgba, cstd = sample_known_grid_frame(
            fr,
            bg_mask=bg_mask,
            origin_xy=(ox, oy),
            native_wh=(nw, nh),
            scale=eff_scale,
            bg_rgb=bg_rgb,
            return_cell_std=True,
        )
        q_rgba, _ = quantize_to_ref_palette(
            nat_rgba,
            ref_pal,
            new_color_thresh=color_thresh,
            max_colors=max_colors,
        )
        quant_list.append(q_rgba)
        cell_std_list.append(cstd)

    # Step 2: Select representative keyframes (supports 2-8 keys cleanly)
    chosen_idxs, key_meta = select_keyframes(
        quant_list,
        fps=fps,
        num_keys=keys,
        min_ms=min_ms,
        max_ms=max_ms,
    )

    peak_key_idx = (
        int(np.argmax([m["pose_diff_from_start"] for m in key_meta]))
        if len(key_meta) > 1
        else 0
    )

    fp_idx_set = set()
    if face_parts:
        if face_parts_frames == "all":
            fp_idx_set = set(range(len(chosen_idxs)))
        elif face_parts_frames == "non-start":
            fp_idx_set = set(range(1, len(chosen_idxs)))
        elif face_parts_frames == "peak":
            fp_idx_set = {peak_key_idx}
        else:
            for tok in face_parts_frames.split(","):
                if tok.strip().isdigit():
                    fp_idx_set.add(int(tok.strip()))

    out_dir.mkdir(parents=True, exist_ok=True)
    ref_dir = out_dir / "ref"
    final_dir = out_dir / "final"
    uncertain_dir = out_dir / "uncertain"
    ref_dir.mkdir(parents=True, exist_ok=True)
    final_dir.mkdir(parents=True, exist_ok=True)
    uncertain_dir.mkdir(parents=True, exist_ok=True)

    comp_rows: List[Dict] = []
    cleaned_keys: List[np.ndarray] = []
    durations_ms: List[int] = []
    key_reports: List[Dict] = []
    warnings_all: List[str] = []

    eff_shake_spec = None if no_peak_shake else dict(peak_shake or DEFAULT_PEAK_SHAKE)

    for j, (fidx, meta) in enumerate(zip(chosen_idxs, key_meta)):
        raw_q = quant_list[fidx].copy()
        # Keep clean binary alpha on raw ref frame for reference viewing
        raw_q[raw_q[..., 3] < 128] = 0
        raw_q[raw_q[..., 3] >= 128, 3] = 255
        ref_clean_a = keep_main_component_and_strip_orphans(raw_q[..., 3] > 0)
        raw_q[~ref_clean_a] = (0, 0, 0, 0)

        # Save video reference frame (`ref/key-XX.png`)
        ref_png = ref_dir / f"key-{j:02d}.png"
        Image.fromarray(raw_q).save(ref_png)

        ox, oy = origins[fidx]
        drift = (ox - origin0[0], oy - origin0[1])

        # Detect blurry video blobs on raw frame before cleanup
        blur_hints, blur_coords = detect_blurry_blob_hints(cell_std_list[fidx], raw_q[..., 3] > 0)

        # Build style-locked final frame (`final/key-XX.png` & `key-XX.png`)
        work = raw_q.copy()
        lock_ref = ref_start
        if ref_end is not None and j == len(chosen_idxs) - 1:
            if compute_pose_distance(work, ref_end) < compute_pose_distance(work, ref_start):
                lock_ref = ref_end
        if no_steady_lock:
            steady_stats = {"locked_px": 0, "fg_px": int(np.sum(work[..., 3] > 0)), "locked_pct": 0.0}
        else:
            work, steady_stats = apply_steady_lock(work, lock_ref, rgb_thresh=steady_thresh)

        head_shift = (0, 0)
        if face_parts and j in fp_idx_set:
            eff_rig = rig_path or (Path(__file__).resolve().parents[3] / "art" / "puppet" / "rig.json")
            work, head_shift = apply_face_parts_overlay(
                work, ref_start, face_parts, rig_path=eff_rig, puppet_src=puppet_src
            )

        clean_a = keep_main_component_and_strip_orphans(work[..., 3] > 0)
        work[~clean_a] = (0, 0, 0, 0)

        # 1px outer outline audit & completion
        work, breaks_before, breaks_after = count_and_complete_outer_outline(
            work, outline_rgb=INK_RGB, complete=not no_outline_complete
        )

        # Whites cleanup
        whites_changed = 0
        if not no_whites_clean:
            try:
                w_res = clean_whites(work)
                work = w_res["cleaned_rgba"]
                whites_changed = int(w_res["changed_count"])
            except Exception:
                whites_changed = 0

        # Safe high-confidence compression speckle cleanup on final frame
        speckles_cleaned = 0
        if not no_speckle_clean:
            work, speckles_cleaned = apply_high_conf_speckle_clean(work, ref_pal, min_conf=0.88)

        # Press spurious Veo mud colors strictly back into idle-0 palette
        work, final_new_cols = press_spurious_new_colors(
            work, ref_pal, max_new_colors=max_new_colors, min_keep_px=10
        )
        work[work[..., 3] < 128] = 0
        work[work[..., 3] >= 128, 3] = 255
        clean_a2 = keep_main_component_and_strip_orphans(work[..., 3] > 0)
        work[~clean_a2] = (0, 0, 0, 0)

        final_png = final_dir / f"key-{j:02d}.png"
        key_png = out_dir / f"key-{j:02d}.png"
        Image.fromarray(work).save(final_png)
        Image.fromarray(work).save(key_png)

        chk = sprite_check.check_sprite(final_png, max_colors=max_colors)
        sp_rep = detect_speckles(work, ref_palette=ref_pal)
        h_audit = evaluate_height_deviation(work, ref_start, max_diff=1)
        if h_audit["warning"]:
            warnings_all.append(f"key-{j:02d}: {h_audit['warning']}")
        if blur_hints:
            z_str = ", ".join(f"{h['zone']}({h['px_count']}px)" for h in blur_hints[:3])
            warnings_all.append(f"key-{j:02d}: blurry video blob hint -> {z_str}")

        # Write uncertain JSON (remaining speckles + blurry blob coords) for clean-review editor overlay
        unc_items = [{"x": int(it["x"]), "y": int(it["y"])} for it in sp_rep["items"]]
        seen_xy = {(it["x"], it["y"]) for it in unc_items}
        for bx, by in blur_coords:
            if (bx, by) not in seen_xy:
                unc_items.append({"x": bx, "y": by})
                seen_xy.add((bx, by))
        (uncertain_dir / f"key-{j:02d}.json").write_text(
            json.dumps(
                {"sprite": f"key-{j:02d}.png", "uncertain": unc_items, "blurry_hints": blur_hints},
                indent=2,
                ensure_ascii=False,
            )
            + "\n",
            encoding="utf-8",
        )

        style_score = {
            "check_pass": bool(chk["pass"]),
            "color_count": int(chk["color_count"]),
            "new_colors_count": len(final_new_cols),
            "new_colors_hex": [f"#{r:02x}{g:02x}{b:02x}" for r, g, b in final_new_cols],
            "non_binary_alpha_px": int(chk["non_binary_alpha_px"]),
            "orphan_px": int(chk["orphan_px"]),
            "speckles": int(sp_rep["count"]),
            "speckles_cleaned_px": int(speckles_cleaned),
            "whites_cleaned_px": int(whites_changed),
            "outline_breaks_before": int(breaks_before),
            "outline_breaks_after": int(breaks_after),
            "steady_locked_pct": float(steady_stats["locked_pct"]),
            "head_shift": [int(head_shift[0]), int(head_shift[1])],
            "height_diff_px": int(h_audit["height_diff_px"]),
            "top_diff_px": int(h_audit["top_diff_px"]),
            "baseline_diff_px": int(h_audit["baseline_diff_px"]),
            "height_within_1px": bool(h_audit["within_1px"]),
            "height_warning": h_audit["warning"],
            "blurry_hints": blur_hints,
        }

        fr = frames_rgb[fidx]
        fh_v, fw_v = fr.shape[:2]
        vx0 = max(0, int(round(ox)))
        vy0 = max(0, int(round(oy)))
        vx1 = min(fw_v, int(round(ox + nw * eff_scale)))
        vy1 = min(fh_v, int(round(oy + nh * eff_scale)))
        vid_crop = fr if (vx1 <= vx0 or vy1 <= vy0) else fr[vy0:vy1, vx0:vx1]

        frame_shake = eff_shake_spec if (eff_shake_spec is not None and j == peak_key_idx and len(chosen_idxs) > 1) else None

        comp_rows.append(
            {
                "meta": meta,
                "drift": drift,
                "video_crop_rgb": vid_crop,
                "raw_rgba": raw_q,
                "cleaned_rgba": work,
                "style": style_score,
                "shake": frame_shake,
            }
        )
        cleaned_keys.append(work)
        durations_ms.append(int(meta["ms"]))

        entry = dict(meta)
        entry["file"] = key_png.name
        entry["ref_file"] = f"ref/{ref_png.name}"
        entry["final_file"] = f"final/{final_png.name}"
        entry["is_peak"] = bool(j == peak_key_idx)
        entry["shake"] = frame_shake
        entry["drift_px"] = [round(drift[0], 2), round(drift[1], 2)]
        entry["origin_px"] = [round(ox, 2), round(oy, 2)]
        entry["style"] = style_score
        key_reports.append(entry)

    # Register standalone clean-review dataset (`left = video ref`, `right = editable final`)
    review_manifest_path: Optional[str] = None
    if not no_review_set:
        eff_review_dir = review_dir or (out_dir / "review")
        rs_res = build_review_set(
            orig_paths=[ref_dir],
            clean_paths=[final_dir],
            out_dir=eff_review_dir,
            uncertain_paths=[uncertain_dir],
            force=True,
            who_override=who,
            default_ms=int(durations_ms[0]) if durations_ms else 250,
        )
        # Patch per-frame durations & peak shake notes into review/manifest.json cleanly
        rm_path = Path(rs_res["manifest"])
        rm_data = json.loads(rm_path.read_text(encoding="utf-8"))
        by_n = {k["key_idx"]: k for k in key_reports}
        for fr_entry in rm_data.get("frames", []):
            kr = by_n.get(int(fr_entry.get("n", -1)))
            if kr is not None:
                fr_entry["ms"] = int(kr["ms"])
                if kr.get("shake"):
                    fr_entry["shake"] = kr["shake"]
        rm_path.write_text(json.dumps(rm_data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        review_manifest_path = str(rm_path)

    compare_path = out_dir / f"compare-{compare_scale}x.png"
    gif_path = out_dir / f"preview-{compare_scale}x.gif"
    timing_path = out_dir / "timing.json"

    render_clip_comparison_sheet(
        comp_rows,
        compare_path,
        scale=compare_scale,
        title=f"from-clip: {video_path.name} ({len(frames_rgb)}f @ {fps:.1f}fps -> {len(key_reports)} keys, scale={eff_scale:.2f}x [{scale_mode}], bg={bg})",
    )
    render_clip_preview_gif(cleaned_keys, durations_ms, gif_path, scale=compare_scale)

    summary = {
        "source": str(video_path),
        "ref_start": str(ref_start_path),
        "ref_end": str(ref_end_path) if ref_end_path else None,
        "scale": round(float(eff_scale), 4),
        "scale_mode": scale_mode,
        "scale_detect_info": scale_info,
        "bg": bg,
        "fps": round(float(fps), 3),
        "total_video_frames": len(frames_rgb),
        "canvas": [nw, nh],
        "baseline": bl,
        "face_parts": face_parts or {},
        "total_duration_ms": int(sum(durations_ms)),
        "peak_key_idx": peak_key_idx,
        "shake_proposal": eff_shake_spec,
        "keys": key_reports,
        "style_summary": {
            "all_check_pass": all(k["style"]["check_pass"] for k in key_reports),
            "max_new_colors": max((k["style"]["new_colors_count"] for k in key_reports), default=0),
            "total_speckles": sum(k["style"]["speckles"] for k in key_reports),
            "total_speckles_cleaned": sum(k["style"]["speckles_cleaned_px"] for k in key_reports),
            "total_outline_breaks_before": sum(k["style"]["outline_breaks_before"] for k in key_reports),
            "total_outline_breaks_after": sum(k["style"]["outline_breaks_after"] for k in key_reports),
            "max_height_diff_px": max((k["style"]["height_diff_px"] for k in key_reports), default=0),
            "max_baseline_diff_px": max((k["style"]["baseline_diff_px"] for k in key_reports), default=0),
            "avg_steady_locked_pct": round(
                float(np.mean([k["style"]["steady_locked_pct"] for k in key_reports])) if key_reports else 0.0, 1
            ),
            "warnings": warnings_all,
        },
        "outputs": {
            "timing_json": str(timing_path),
            "compare_png": str(compare_path),
            "preview_gif": str(gif_path),
            "ref_frames": [str(ref_dir / k["file"]) for k in key_reports],
            "final_frames": [str(final_dir / k["file"]) for k in key_reports],
            "keyframes": [str(out_dir / k["file"]) for k in key_reports],
            "review_manifest": review_manifest_path,
        },
    }
    timing_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return summary
