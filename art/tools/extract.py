#!/usr/bin/env python3
"""Extract frames from Oo肥鱼O reference videos and build labeled contact sheets.

Usage:
    python art/tools/extract.py --bv BV1jdyyzUEsb BV1241GzGEru BV1JUyyzWEXB
    python art/tools/extract.py --bv BV1241GzGEru --interval 0.1 --start 4.0 --end 10.0
    python art/tools/extract.py --all --interval 0.2 --sheet
"""

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

DEFAULT_SRC_ROOT = Path("G:/hz/codes/Logox/.superpowers/theater-refs/oo")
DEFAULT_OUT_ROOT = Path("art/source/frames")
DEFAULT_SHEET_ROOT = Path("art/source/sheets")
PRIMARY_BVS = ["BV1jdyyzUEsb", "BV1241GzGEru", "BV1JUyyzWEXB"]


def find_video(src_root: Path, bv: str) -> Path:
    candidate = src_root / bv / f"{bv}.mp4"
    if candidate.is_file():
        return candidate
    bv_dir = src_root / bv
    if bv_dir.is_dir():
        mp4s = sorted(bv_dir.glob("*.mp4"))
        if mp4s:
            return mp4s[0]
    raise FileNotFoundError(f"Video not found for {bv} under {src_root}")


def probe_video(video_path: Path):
    cmd = [
        "ffprobe",
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1",
        str(video_path),
    ]
    out = subprocess.check_output(cmd, text=True)
    info = {}
    for line in out.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            info[k.strip()] = v.strip()
    return {
        "width": int(info["width"]),
        "height": int(info["height"]),
        "r_frame_rate": info.get("r_frame_rate", "30/1"),
        "duration": float(info.get("duration", "0")),
    }


def extract_frames(
    video_path: Path,
    out_dir: Path,
    interval: float = 0.2,
    start: float = None,
    end: float = None,
    overwrite: bool = False,
):
    """Extract frames at fixed timestamp interval using ffmpeg fps filter + showinfo."""
    out_dir.mkdir(parents=True, exist_ok=True)
    fps = 1.0 / interval

    tmp_dir = out_dir / "_tmp_extract"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    for old in tmp_dir.glob("*.png"):
        old.unlink()

    vf_parts = []
    if start is not None or end is not None:
        t0 = start if start is not None else 0.0
        if end is not None:
            vf_parts.append(f"trim=start={t0}:end={end}")
        else:
            vf_parts.append(f"trim=start={t0}")
        vf_parts.append(f"fps={fps:.6f}:start_time={t0}:round=near")
    else:
        vf_parts.append(f"fps={fps:.6f}:start_time=0:round=near")
    vf_parts.append("showinfo")
    vf = ",".join(vf_parts)

    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-y",
        "-i", str(video_path),
        "-vf", vf,
        "-vsync", "0",
        str(tmp_dir / "raw_%06d.png"),
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed on {video_path}:\n{proc.stderr[-1000:]}")

    # Parse actual pts_time from showinfo lines
    pts_times = []
    for line in proc.stderr.splitlines():
        m = re.search(r"pts_time:\s*([0-9]+(?:\.[0-9]+)?)", line)
        if m:
            pts_times.append(float(m.group(1)))

    raw_files = sorted(tmp_dir.glob("raw_*.png"))
    saved = []
    for idx, raw_file in enumerate(raw_files):
        if idx < len(pts_times):
            t = pts_times[idx]
        else:
            t0 = start if start is not None else 0.0
            t = t0 + idx * interval
        # Format timestamp to 0.1s precision with leading zeros for clean sorting
        name = f"{t:05.1f}.png"
        dst = out_dir / name
        if dst.exists():
            if overwrite:
                dst.unlink()
                raw_file.replace(dst)
            else:
                raw_file.unlink()
        else:
            raw_file.replace(dst)
        saved.append((t, dst))

    try:
        tmp_dir.rmdir()
    except OSError:
        pass

    return saved


def build_contact_sheet(
    frames_dir: Path,
    sheet_path: Path,
    cols: int = 10,
    thumb_w: int = 240,
    step: int = 1,
    max_per_sheet: int = 120,
):
    """Build one or more labeled contact sheet PNGs from extracted frames."""
    pngs = sorted(p for p in frames_dir.glob("*.png") if not p.name.startswith("raw_"))
    if not pngs:
        return []
    pngs = pngs[::step]

    sheet_path.parent.mkdir(parents=True, exist_ok=True)
    sample = Image.open(pngs[0])
    sw, sh = sample.size
    thumb_h = max(1, int(round(sh * (thumb_w / sw))))
    label_h = 22
    pad = 4

    try:
        font = ImageFont.truetype("C:/Windows/Fonts/consola.ttf", 14)
    except Exception:
        font = ImageFont.load_default()

    outputs = []
    chunks = [pngs[i:i + max_per_sheet] for i in range(0, len(pngs), max_per_sheet)]
    for part_idx, chunk in enumerate(chunks):
        rows = (len(chunk) + cols - 1) // cols
        cell_w = thumb_w + pad
        cell_h = thumb_h + label_h + pad
        canvas = Image.new("RGB", (cols * cell_w + pad, rows * cell_h + pad), (24, 22, 34))
        draw = ImageDraw.Draw(canvas)

        for i, p in enumerate(chunk):
            r, c = divmod(i, cols)
            x = pad + c * cell_w
            y = pad + r * cell_h
            im = Image.open(p).convert("RGB")
            im = im.resize((thumb_w, thumb_h), Image.BILINEAR)
            canvas.paste(im, (x, y))
            label = f"{p.stem}s"
            draw.rectangle([x, y + thumb_h, x + thumb_w, y + thumb_h + label_h], fill=(38, 34, 54))
            draw.text((x + 4, y + thumb_h + 3), label, fill=(240, 235, 255), font=font)

        if len(chunks) == 1:
            out_file = sheet_path
        else:
            out_file = sheet_path.with_name(f"{sheet_path.stem}-p{part_idx + 1}{sheet_path.suffix}")
        canvas.save(out_file)
        outputs.append(out_file)
    return outputs


def main():
    parser = argparse.ArgumentParser(description="Extract reference video frames.")
    parser.add_argument("--bv", nargs="+", help="BV IDs to extract")
    parser.add_argument("--all", action="store_true", help="Extract all BV folders in src-root")
    parser.add_argument("--src-root", type=Path, default=DEFAULT_SRC_ROOT)
    parser.add_argument("--out-root", type=Path, default=DEFAULT_OUT_ROOT)
    parser.add_argument("--sheet-root", type=Path, default=DEFAULT_SHEET_ROOT)
    parser.add_argument("--interval", type=float, default=0.2, help="Seconds between frames (default: 0.2)")
    parser.add_argument("--start", type=float, default=None, help="Optional start timestamp (s)")
    parser.add_argument("--end", type=float, default=None, help="Optional end timestamp (s)")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite existing frames")
    parser.add_argument("--sheet", action="store_true", help="Generate labeled contact sheets")
    parser.add_argument("--sheet-cols", type=int, default=10)
    parser.add_argument("--sheet-thumb-w", type=int, default=200)
    parser.add_argument("--sheet-step", type=int, default=1)
    parser.add_argument("--sheet-only", action="store_true", help="Only build contact sheets from existing frames")
    args = parser.parse_args()

    if args.all:
        bvs = sorted(
            d.name for d in args.src_root.iterdir()
            if d.is_dir() and any(d.glob("*.mp4"))
        )
    elif args.bv:
        bvs = args.bv
    else:
        bvs = PRIMARY_BVS

    for bv in bvs:
        out_dir = args.out_root / bv
        if not args.sheet_only:
            video = find_video(args.src_root, bv)
            meta = probe_video(video)
            saved = extract_frames(
                video, out_dir,
                interval=args.interval,
                start=args.start,
                end=args.end,
                overwrite=args.overwrite,
            )
            print(
                f"[{bv}] {meta['width']}x{meta['height']} dur={meta['duration']:.2f}s -> "
                f"{len(saved)} frames in {out_dir}"
            )
        if args.sheet or args.sheet_only:
            sheets = build_contact_sheet(
                out_dir,
                args.sheet_root / f"{bv}.png",
                cols=args.sheet_cols,
                thumb_w=args.sheet_thumb_w,
                step=args.sheet_step,
            )
            for s in sheets:
                print(f"  sheet: {s}")


if __name__ == "__main__":
    main()
