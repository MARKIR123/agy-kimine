#!/usr/bin/env python3
"""Detect pixel-art grid scale and phase offset in video frames, and measure sprite native sizes.

Usage:
    python art/tools/grid.py detect art/source/frames/BV1jdyyzUEsb/08.0.png --roi 400,200,900,720
    python art/tools/grid.py batch art/source/frames/BV1jdyyzUEsb --samples 10
    python art/tools/grid.py measure art/source/frames/BV1241GzGEru/05.0.png --roi 100,600,350,950 --scale 5.0
"""

import argparse
import json
import math
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from PIL import Image


def parse_roi(roi_str: Optional[str], w: int, h: int) -> Tuple[int, int, int, int]:
    if not roi_str:
        return (0, 0, w, h)
    parts = [int(x.strip()) for x in roi_str.split(",")]
    if len(parts) != 4:
        raise ValueError(f"ROI must be x0,y0,x1,y1; got {roi_str}")
    x0, y0, x1, y1 = parts
    x0 = max(0, min(w - 1, x0))
    y0 = max(0, min(h - 1, y0))
    x1 = max(x0 + 1, min(w, x1))
    y1 = max(y0 + 1, min(h, y1))
    return (x0, y0, x1, y1)


def edge_profiles(img: Image.Image, roi: Tuple[int, int, int, int]) -> Tuple[List[float], List[float]]:
    """Compute 1D horizontal (gx) and vertical (gy) mean L1 RGB gradient profiles."""
    crop = img.convert("RGB").crop(roi)
    w, h = crop.size
    px = crop.load()

    gx = [0.0] * (w - 1)
    gy = [0.0] * (h - 1)

    for y in range(h):
        r0, g0, b0 = px[0, y]
        for x in range(1, w):
            r1, g1, b1 = px[x, y]
            d = abs(r1 - r0) + abs(g1 - g0) + abs(b1 - b0)
            gx[x - 1] += d
            r0, g0, b0 = r1, g1, b1

    for x in range(w):
        r0, g0, b0 = px[x, 0]
        for y in range(1, h):
            r1, g1, b1 = px[x, y]
            d = abs(r1 - r0) + abs(g1 - g0) + abs(b1 - b0)
            gy[y - 1] += d
            r0, g0, b0 = r1, g1, b1

    gx = [v / max(1, h) for v in gx]
    gy = [v / max(1, w) for v in gy]
    return gx, gy


def score_period_1d(
    profile: List[float],
    min_scale: float = 2.0,
    max_scale: float = 12.0,
    step: float = 0.05,
) -> Dict:
    """Find best grid period S and boundary phase offset in a 1D gradient profile.

    At true art-pixel boundaries x = off + k*S, profile[x] is large while interior
    positions are small. We score each candidate period S by the contrast between
    the best boundary phase and the interior median/mean, penalizing harmonic multiples
    by comparing S against S/2 when S/2 is within range.
    """
    n = len(profile)
    if n < 16:
        return {"scale": 1.0, "offset": 0.0, "score": 0.0, "candidates": []}

    mean_val = sum(profile) / n
    if mean_val < 1e-6:
        return {"scale": 1.0, "offset": 0.0, "score": 0.0, "candidates": []}

    def eval_period(S: float) -> Tuple[float, float, float]:
        # Sample phase offsets across [0, S)
        num_phases = max(12, int(round(S * 4)))
        best_peak = -1.0
        best_off = 0.0
        phase_vals = []
        for pi in range(num_phases):
            off = (pi / num_phases) * S
            total = 0.0
            cnt = 0
            k = 0
            while True:
                idx = int(round(off + k * S))
                if idx >= n:
                    break
                total += profile[idx]
                cnt += 1
                k += 1
            val = total / max(1, cnt)
            phase_vals.append(val)
            if val > best_peak:
                best_peak = val
                best_off = off
        # Contrast: peak phase relative to minimum (interior) phase and global mean
        min_phase = min(phase_vals)
        contrast = (best_peak - min_phase) / (mean_val + 1e-6)
        return contrast, best_off, best_peak / (mean_val + 1e-6)

    # First evaluate fine grid of periods
    results = []
    steps = int(round((max_scale - min_scale) / step))
    for i in range(steps + 1):
        S = round(min_scale + i * step, 4)
        contrast, off, ratio = eval_period(S)
        results.append((S, contrast, off, ratio))

    # Avoid picking 2*S (a harmonic) over S: if S/2 is in range and has >= 75% of S's contrast,
    # S is likely just a harmonic multiple.
    by_scale = {r[0]: r for r in results}

    def find_nearest(target: float):
        best = None
        for r in results:
            if abs(r[0] - target) <= step * 1.5:
                if best is None or r[1] > best[1]:
                    best = r
        return best

    penalized = []
    for S, contrast, off, ratio in results:
        eff = contrast
        for div in (2, 3):
            sub = S / div
            if sub >= min_scale:
                sub_r = find_nearest(sub)
                if sub_r and sub_r[1] >= contrast * 0.58:
                    eff *= 0.55
                    break
        penalized.append((eff, S, contrast, off, ratio))

    penalized.sort(key=lambda t: t[0], reverse=True)
    top = penalized[0]

    # Refine around top S at 0.01 precision
    best_S = top[1]
    best_contrast = top[2]
    best_off = top[3]
    best_ratio = top[4]
    for delta in range(-10, 11):
        S_try = round(top[1] + delta * 0.01, 4)
        if S_try < min_scale or S_try > max_scale:
            continue
        c, o, r = eval_period(S_try)
        if c > best_contrast:
            best_S, best_contrast, best_off, best_ratio = S_try, c, o, r

    # Summarize top distinct local peaks (spaced by >= 0.4)
    peaks = []
    for eff, S, contrast, off, ratio in penalized:
        if all(abs(S - p["scale"]) >= 0.4 for p in peaks):
            peaks.append({
                "scale": round(S, 3),
                "offset": round(off, 2),
                "contrast": round(contrast, 3),
                "peak_ratio": round(ratio, 3),
                "eff_score": round(eff, 3),
            })
        if len(peaks) >= 5:
            break

    return {
        "scale": round(best_S, 3),
        "offset": round(best_off, 2),
        "contrast": round(best_contrast, 3),
        "peak_ratio": round(best_ratio, 3),
        "candidates": peaks,
    }


def detect_grid(
    img_path: Path,
    roi_str: Optional[str] = None,
    min_scale: float = 2.0,
    max_scale: float = 12.0,
) -> Dict:
    img = Image.open(img_path)
    w, h = img.size
    roi = parse_roi(roi_str, w, h)
    gx, gy = edge_profiles(img, roi)
    res_x = score_period_1d(gx, min_scale=min_scale, max_scale=max_scale)
    res_y = score_period_1d(gy, min_scale=min_scale, max_scale=max_scale)
    # Shift offsets back into full-image coordinates (profile index i is transition between i and i+1)
    res_x["image_offset"] = round((roi[0] + 1 + res_x["offset"]) % res_x["scale"], 2)
    res_y["image_offset"] = round((roi[1] + 1 + res_y["offset"]) % res_y["scale"], 2)
    return {
        "file": str(img_path),
        "size": [w, h],
        "roi": list(roi),
        "x": res_x,
        "y": res_y,
    }


def detect_batch(
    frames_dir: Path,
    samples: int = 12,
    roi_str: Optional[str] = None,
    min_scale: float = 2.0,
    max_scale: float = 12.0,
) -> Dict:
    pngs = sorted(p for p in frames_dir.glob("*.png") if not p.name.startswith("raw_"))
    if not pngs:
        raise FileNotFoundError(f"No frames in {frames_dir}")
    if len(pngs) > samples:
        step = len(pngs) / samples
        chosen = [pngs[int(i * step)] for i in range(samples)]
    else:
        chosen = pngs

    per_frame = []
    xs, ys = [], []
    for p in chosen:
        r = detect_grid(p, roi_str=roi_str, min_scale=min_scale, max_scale=max_scale)
        per_frame.append({
            "frame": p.name,
            "sx": r["x"]["scale"],
            "ox": r["x"]["image_offset"],
            "cx": r["x"]["contrast"],
            "sy": r["y"]["scale"],
            "oy": r["y"]["image_offset"],
            "cy": r["y"]["contrast"],
        })
        if r["x"]["contrast"] >= 0.4:
            xs.append(r["x"]["scale"])
        if r["y"]["contrast"] >= 0.4:
            ys.append(r["y"]["scale"])

    def median(vals: List[float]) -> Optional[float]:
        if not vals:
            return None
        s = sorted(vals)
        m = len(s) // 2
        return round(s[m] if len(s) % 2 else 0.5 * (s[m - 1] + s[m]), 3)

    return {
        "dir": str(frames_dir),
        "samples": len(chosen),
        "median_sx": median(xs),
        "median_sy": median(ys),
        "frames": per_frame,
    }


def main():
    parser = argparse.ArgumentParser(description="Pixel-art grid scale & offset detector.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_det = sub.add_parser("detect", help="Detect pixel grid on one frame")
    p_det.add_argument("image", type=Path)
    p_det.add_argument("--roi", type=str, default=None, help="x0,y0,x1,y1")
    p_det.add_argument("--min-scale", type=float, default=2.0)
    p_det.add_argument("--max-scale", type=float, default=12.0)

    p_bat = sub.add_parser("batch", help="Detect pixel grid across sampled frames in a folder")
    p_bat.add_argument("dir", type=Path)
    p_bat.add_argument("--samples", type=int, default=12)
    p_bat.add_argument("--roi", type=str, default=None)
    p_bat.add_argument("--min-scale", type=float, default=2.0)
    p_bat.add_argument("--max-scale", type=float, default=12.0)

    args = parser.parse_args()
    if args.cmd == "detect":
        res = detect_grid(args.image, roi_str=args.roi, min_scale=args.min_scale, max_scale=args.max_scale)
        print(json.dumps(res, indent=2))
    elif args.cmd == "batch":
        res = detect_batch(args.dir, samples=args.samples, roi_str=args.roi, min_scale=args.min_scale, max_scale=args.max_scale)
        print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
