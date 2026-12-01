"""Grid pitch/phase detection (with subpixel drift snapping) and cell sampling."""

import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parents[1]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import grid as grid_tool  # noqa: E402


def detect_grid_params(
    img: Image.Image,
    roi: Optional[Tuple[int, int, int, int]] = None,
    min_scale: float = 4.0,
    max_scale: float = 14.0,
    step: float = 0.05,
) -> Dict:
    """
    Detect art-pixel grid pitch `(sx, sy)` and phase `(ox, oy)` on `img`.
    When `roi` is omitted, automatically tightly bounds non-white foreground content.
    """
    rgb = img.convert("RGB")
    w, h = rgb.size
    arr = np.array(rgb, dtype=np.uint8)
    if roi is None:
        nonw = np.any(arr < 245, axis=-1)
        ys, xs = np.where(nonw)
        if len(xs) > 0:
            x0, x1 = int(xs.min()), int(xs.max()) + 1
            y0, y1 = int(ys.min()), int(ys.max()) + 1
        else:
            x0, y0, x1, y1 = 0, 0, w, h
        eff_roi = (max(0, x0 - 4), max(0, y0 - 4), min(w, x1 + 4), min(h, y1 + 4))
    else:
        x0, y0, x1, y1 = roi
        eff_roi = (max(0, x0), max(0, y0), min(w, x1), min(h, y1))

    gx, gy = grid_tool.edge_profiles(rgb, eff_roi)
    rx = grid_tool.score_period_1d(gx, min_scale=min_scale, max_scale=max_scale, step=step)
    ry = grid_tool.score_period_1d(gy, min_scale=min_scale, max_scale=max_scale, step=step)
    sx = float(rx["scale"])
    sy = float(ry["scale"])
    return {
        "bbox": (eff_roi[0], eff_roi[1], eff_roi[2], eff_roi[3]),
        "roi": eff_roi,
        "sx": sx,
        "sy": sy,
        "ox": (eff_roi[0] + float(rx["offset"])) % sx if sx > 0 else 0.0,
        "oy": (eff_roi[1] + float(ry["offset"])) % sy if sy > 0 else 0.0,
        "cx": float(rx["contrast"]),
        "cy": float(ry["contrast"]),
    }


def build_edge_locked_lines(
    profile: Sequence[float],
    length: int,
    scale: float,
    offset: float,
    search_radius: float = 1.6,
) -> List[float]:
    """
    Build monotonically spaced grid boundary lines starting near `offset` with nominal
    step `scale`, gently snapping each boundary to the strongest local gradient peak
    within +-search_radius pixels to absorb subtle non-uniformity/drift in AI grids.
    """
    prof = np.asarray(profile, dtype=np.float32)
    mean_p = float(np.mean(prof)) if len(prof) > 0 else 1.0
    lines: List[float] = []
    pos = float(offset)
    while pos - scale >= 0:
        pos -= scale

    while pos <= length:
        if 0 <= pos < len(prof):
            lo = max(0, int(round(pos - search_radius)))
            hi = min(len(prof) - 1, int(round(pos + search_radius)))
            window = prof[lo : hi + 1]
            peak_idx = lo + int(np.argmax(window))
            peak_val = float(prof[peak_idx])
            if peak_val > mean_p * 1.15:
                snapped = 0.75 * (peak_idx + 1.0) + 0.25 * pos
                lines.append(snapped)
                pos = 0.65 * (snapped + scale) + 0.35 * (pos + scale)
                continue
        lines.append(pos)
        pos += scale
    return lines


def downsample_on_grid(
    img: Image.Image,
    ginfo: Dict,
    search_radius: float = 1.6,
    min_cell_px: int = 3,
) -> np.ndarray:
    """
    Downsample RGB image onto detected (edge-locked) art-pixel grid using inner-core
    [25%..75%] robust median sampling to eliminate JPEG compression & boundary blur.
    """
    rgb_im = img.convert("RGB")
    rgb = np.array(rgb_im, dtype=np.uint8)
    h, w = rgb.shape[:2]
    gx, gy = grid_tool.edge_profiles(rgb_im, (0, 0, w, h))

    xs = build_edge_locked_lines(gx, w, ginfo["sx"], ginfo["ox"], search_radius=search_radius)
    ys = build_edge_locked_lines(gy, h, ginfo["sy"], ginfo["oy"], search_radius=search_radius)

    x_edges = [max(0, min(w, int(round(v)))) for v in xs]
    y_edges = [max(0, min(h, int(round(v)))) for v in ys]
    eff_min = min(min_cell_px, max(1, int(min(ginfo["sx"], ginfo["sy"]) // 2)))
    x_cells = [(x_edges[i], x_edges[i + 1]) for i in range(len(x_edges) - 1) if x_edges[i + 1] - x_edges[i] >= eff_min]
    y_cells = [(y_edges[i], y_edges[i + 1]) for i in range(len(y_edges) - 1) if y_edges[i + 1] - y_edges[i] >= eff_min]

    out = np.zeros((len(y_cells), len(x_cells), 3), dtype=np.uint8)
    for iy, (ya, yb) in enumerate(y_cells):
        ch = yb - ya
        margin_y = max(1, ch // 4) if ch >= 3 else 0
        cy0 = ya + margin_y
        cy1 = max(cy0 + 1, yb - margin_y)
        for ix, (xa, xb) in enumerate(x_cells):
            cw = xb - xa
            margin_x = max(1, cw // 4) if cw >= 3 else 0
            cx0 = xa + margin_x
            cx1 = max(cx0 + 1, xb - margin_x)
            patch = rgb[cy0:cy1, cx0:cx1].reshape(-1, 3)
            out[iy, ix] = np.median(patch, axis=0).astype(np.uint8)
    return out


def sample_uniform_grid(
    img: Image.Image,
    ginfo: Dict,
    roi: Optional[Tuple[int, int, int, int]] = None,
) -> np.ndarray:
    """
    Sample a video ROI onto its exact uniform art-pixel grid `(sx, sy, ox, oy)`
    using 3x3 inner-center median RGB per cell.
    """
    rgb_im = img.convert("RGB")
    W, H = rgb_im.size
    px = rgb_im.load()
    sx, sy = float(ginfo["sx"]), float(ginfo["sy"])
    ox, oy = float(ginfo["ox"]), float(ginfo["oy"])
    x0, y0, x1, y1 = roi if roi is not None else ginfo["roi"]

    k0x = int(np.floor((x0 - ox) / sx))
    k1x = int(np.ceil((x1 - ox) / sx))
    k0y = int(np.floor((y0 - oy) / sy))
    k1y = int(np.ceil((y1 - oy) / sy))
    gw, gh = max(1, k1x - k0x), max(1, k1y - k0y)

    dx_list = (-0.14 * sx, 0.0, 0.14 * sx)
    dy_list = (-0.14 * sy, 0.0, 0.14 * sy)
    out = np.zeros((gh, gw, 3), dtype=np.uint8)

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
            out[iy, ix] = (rs[m], gs[m], bs[m])
    return out
