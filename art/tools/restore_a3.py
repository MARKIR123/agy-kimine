#!/usr/bin/env python3
"""Batch-restore all Task A3 animations (6 Big Cat + 3 Mini Cat) from reference videos.

Outputs (all under git-ignored art/source/):
  - art/source/big/<anim>-<n>.png   (sulk, wave_oh, cheer, shocked, cry, dragged)
  - art/source/mini/<anim>-<n>.png  (idle, work, shocked; canvas 48x64, baseline=62)
  - art/source/review-a3.png        (8x nearest-neighbor, one row per anim, dark & light bg)
  - art/source/anim/<who>-<anim>@8x.gif

Usage:
    python art/tools/restore_a3.py
    python art/tools/restore_a3.py --debug
"""

import argparse
import sys
from collections import deque
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Tuple
from PIL import Image, ImageDraw

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import restore
import check as sprite_check

FRAMES_DIR = Path("art/source/frames")
BIG_DIR = Path("art/source/big")
MINI_DIR = Path("art/source/mini")
ANIM_DIR = Path("art/source/anim")
REVIEW_PATH = Path("art/source/review-a3.png")


def clean_orphans_and_keep_main(rgba: Image.Image) -> Image.Image:
    """Keep only the largest 8-connected opaque component and strip any 4-connected orphans."""
    w, h = rgba.size
    px = rgba.load()
    opaque = {(x, y) for y in range(h) for x in range(w) if px[x, y][3] >= 128}
    if not opaque:
        return rgba

    visited = set()
    comps = []
    for start in opaque:
        if start in visited:
            continue
        q = deque([start])
        visited.add(start)
        comp = []
        while q:
            cx, cy = q.popleft()
            comp.append((cx, cy))
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nb = (cx + dx, cy + dy)
                    if nb in opaque and nb not in visited:
                        visited.add(nb)
                        q.append(nb)
        comps.append(comp)
    comps.sort(key=len, reverse=True)
    fg = set(comps[0])

    changed = True
    while changed:
        changed = False
        drop = [
            (x, y) for (x, y) in fg
            if sum(1 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)) if (x + dx, y + dy) in fg) == 0
        ]
        if drop:
            for p in drop:
                fg.remove(p)
            changed = True

    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()
    for (x, y) in fg:
        r, g, b, _ = px[x, y]
        opx[x, y] = (r, g, b, 255)
    return out


def clear_rect(img: Image.Image, rect: Tuple[int, int, int, int]) -> Image.Image:
    """Zero alpha inside (x0, y0, x1, y1)."""
    out = img.copy()
    px = out.load()
    w, h = out.size
    x0, y0, x1, y1 = rect
    for y in range(max(0, y0), min(h, y1)):
        for x in range(max(0, x0), min(w, x1)):
            px[x, y] = (0, 0, 0, 0)
    return out


def restore_single_frame(
    frame_path: Path,
    roi: Tuple[int, int, int, int],
    mode: str = "dark_bg",
    coarse_min: float = 3.5,
    coarse_max: float = 5.5,
    fixed_scale: Optional[float] = None,
    protect_rows_top: int = 0,
    protect_rows_bottom: int = 0,
    pocket_seeds: Optional[Sequence[Tuple[int, int]]] = None,
    pre_clear_rects: Optional[Sequence[Tuple[int, int, int, int]]] = None,
    post_clear_rects: Optional[Sequence[Tuple[int, int, int, int]]] = None,
    keep_pixels: Optional[Iterable[Tuple[int, int]]] = None,
    drop_pixels: Optional[Iterable[Tuple[int, int]]] = None,
    step_l1_thresh: int = 58,
    debug_tag: Optional[str] = None,
) -> Tuple[Image.Image, Dict]:
    """Detect grid, downsample, segment, quantize to canonical palette, and return RGBA."""
    im = Image.open(frame_path).convert("RGB")
    if fixed_scale is not None:
        ginfo = restore.fine_detect_grid(
            frame_path, roi=roi,
            coarse_min=fixed_scale - 0.15, coarse_max=fixed_scale + 0.15,
            fine_half=0.04, fine_step=0.002,
        )
    else:
        ginfo = restore.fine_detect_grid(frame_path, roi=roi, coarse_min=coarse_min, coarse_max=coarse_max)

    ds = restore.downsample_interior_median(im, roi, ginfo["sx"], ginfo["sy"], ginfo["ox"], ginfo["oy"])
    if debug_tag:
        Path("art/source/_debug_a3").mkdir(parents=True, exist_ok=True)
        ds.save(f"art/source/_debug_a3/{debug_tag}_ds.png")

    extra_drops = list(drop_pixels) if drop_pixels else []
    extra_seeds = list(pocket_seeds) if pocket_seeds else []

    # Paint neighbor-character/sign corners with pure neutral background color AND seed them as BG
    if pre_clear_rects:
        ds = ds.copy()
        dpx = ds.load()
        bg_fill = (28, 22, 46) if mode == "dark_bg" else (240, 232, 220)
        for (x0, y0, x1, y1) in pre_clear_rects:
            for y in range(max(0, y0), min(ds.height, y1)):
                for x in range(max(0, x0), min(ds.width, x1)):
                    dpx[x, y] = bg_fill
                    extra_drops.append((x, y))
            cx = max(0, min(ds.width - 1, (x0 + x1) // 2))
            cy = max(0, min(ds.height - 1, (y0 + y1) // 2))
            extra_seeds.append((cx, cy))

    if mode == "bright_bg":
        rgba_raw = restore.segment_bright_bg(
            ds,
            pocket_seeds=extra_seeds,
            keep_pixels=keep_pixels,
            drop_pixels=extra_drops,
            protect_rows_top=protect_rows_top,
            protect_rows_bottom=protect_rows_bottom,
        )
    else:
        rgba_raw = restore.segment_closed_outline(
            ds,
            pocket_seeds=extra_seeds,
            step_l1_thresh=step_l1_thresh,
            keep_pixels=keep_pixels,
            drop_pixels=extra_drops,
            protect_rows_top=protect_rows_top,
        )

    if post_clear_rects:
        for rect in post_clear_rects:
            rgba_raw = clear_rect(rgba_raw, rect)
        rgba_raw = clean_orphans_and_keep_main(rgba_raw)

    if debug_tag:
        rgba_raw.save(f"art/source/_debug_a3/{debug_tag}_seg.png")

    rgba_q = restore.quantize_to_palette(rgba_raw, palette=restore.NEON_CAT_PALETTE, max_colors=48)
    rgba_q = clean_orphans_and_keep_main(rgba_q)
    return rgba_q, ginfo


def place_on_canvas(
    rgba: Image.Image,
    canvas_w: int,
    canvas_h: int,
    baseline: int,
    dx: int = 0,
    dy: int = 0,
    force_exact_canvas: bool = False,
) -> Image.Image:
    """Trim sprite and place centered horizontally with bottom on baseline (+ optional offset)."""
    bb = rgba.getbbox()
    if bb is None:
        raise ValueError("Empty sprite cannot be placed on canvas")
    trimmed = rgba.crop(bb)
    tw, th = trimmed.size
    if force_exact_canvas:
        cw, ch = canvas_w, canvas_h
        ox = (cw - tw) // 2 + dx
        oy = baseline - th + 1 + dy
        canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        canvas.paste(trimmed, (ox, oy), trimmed)
        return clean_orphans_and_keep_main(canvas)
    cw = max(canvas_w, tw)
    ch = max(canvas_h, th)
    ox = (cw - tw) // 2 + dx
    oy = baseline - th + 1 + dy
    ox = max(0, min(cw - tw, ox))
    oy = max(0, min(ch - th, oy))
    canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    canvas.paste(trimmed, (ox, oy), trimmed)
    return canvas


def graft_cry_shoes(
    cry_upper: Image.Image,
    cry_full: Image.Image,
    canvas_w: int,
    canvas_h: int,
    baseline: int,
    target_top_y: int = 3,
) -> Image.Image:
    """Complete bottom shoe soles of zoomed cry frames (11.0/11.4/11.8s) using full-body 12.2s.

    Places cry_upper's ahoge at target_top_y (matching idle-0's y=3 so head height & body height
    match idle-0 1:1 at ~119 px), and grafts the bottom 9 rows of dark shoes + purple soles from
    cry_full anchored on baseline=121 (also removing the bottom-right video watermark cleanly).
    """
    full_c = place_on_canvas(cry_full, canvas_w=canvas_w, canvas_h=canvas_h, baseline=baseline)
    up_bb = cry_upper.getbbox()
    up_trim = cry_upper.crop(up_bb)
    uw, uh = up_trim.size

    def x_center_top(im: Image.Image) -> float:
        px = im.load()
        xs = []
        for y in range(im.height // 2):
            for x in range(im.width):
                if px[x, y][3] == 255:
                    xs.append(x)
        return sum(xs) / max(1, len(xs))

    cx_full = x_center_top(full_c)
    cx_up = x_center_top(up_trim)
    ox = int(round(cx_full - cx_up))
    oy = target_top_y

    out = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
    opx = out.load()
    fpx = full_c.load()
    upx = up_trim.load()

    # Graft shoes from full_c (bottom 10 rows: y = baseline-9 .. baseline)
    seam_y = baseline - 9  # y = 112 (right where dark navy shoe upper meets white sock)
    for y in range(seam_y, canvas_h):
        for x in range(canvas_w):
            opx[x, y] = fpx[x, y]

    # Paste zoomed cry upper body (ahoge through white socks) above seam_y
    for y in range(uh):
        ty = oy + y
        if ty < 0 or ty >= seam_y:
            continue
        for x in range(uw):
            tx = ox + x
            if 0 <= tx < canvas_w and upx[x, y][3] == 255:
                opx[tx, ty] = upx[x, y]

    # Bridge any 1px gap across seam_y between socks and shoes using full_c
    for y in range(seam_y - 4, seam_y):
        for x in range(canvas_w):
            if opx[x, y][3] == 0 and fpx[x, y][3] == 255:
                if opx[x, seam_y][3] == 255:
                    opx[x, y] = fpx[x, y]

    return clean_orphans_and_keep_main(out)


def make_dragged_kick_alt(drag0: Image.Image) -> Image.Image:
    """Generate 2nd kicking-legs frame for dragged by alternating left/right leg lift & 1px bob."""
    w, h = drag0.size
    px = drag0.load()
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()

    # Upper body & dress (y < 86) lifted 1px for buoyant suspended bob
    for y in range(1, 86):
        for x in range(w):
            opx[x, y - 1] = px[x, y]

    # Lower legs/tail (y >= 86): left half kicks up 2px, right half kicks down 1px
    mid_x = w // 2
    for y in range(86, h):
        for x in range(w):
            if px[x, y][3] == 0:
                continue
            ty = max(0, y - 2) if x < mid_x else min(h - 1, y + 1)
            opx[x, ty] = px[x, y]

    # Stitch any 1px vertical seam crack around y=84..87
    for y in range(83, 88):
        for x in range(w):
            if opx[x, y][3] == 0 and px[x, y][3] == 255:
                if 0 < y < h - 1 and opx[x, y - 1][3] == 255 and opx[x, y + 1][3] == 255:
                    opx[x, y] = px[x, y]

    return clean_orphans_and_keep_main(out)


def build_anim_gif(
    frames: Sequence[Image.Image],
    out_path: Path,
    scale: int = 8,
    frame_ms: int = 200,
    bg_color: Tuple[int, int, int] = (30, 28, 44),
):
    pad = 4
    w = max(f.width for f in frames)
    h = max(f.height for f in frames)
    cw = (w + pad * 2) * scale
    ch = (h + pad * 2) * scale

    gif_frames = []
    for sp in frames:
        bg = Image.new("RGBA", (cw, ch), (*bg_color, 255))
        up = sp.convert("RGBA").resize((sp.width * scale, sp.height * scale), Image.NEAREST)
        ox = ((w - sp.width) // 2 + pad) * scale
        oy = ((h - sp.height) + pad) * scale
        bg.paste(up, (ox, oy), up)
        gif_frames.append(bg.convert("RGB").quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    gif_frames[0].save(
        out_path,
        save_all=True,
        append_images=gif_frames[1:],
        duration=frame_ms,
        loop=0,
        optimize=False,
    )


def build_review_sheet(
    rows_spec: List[Dict],
    idle0: Image.Image,
    out_path: Path,
    scale: int = 8,
):
    """Build review-a3.png: each animation on one row, 8x nearest-neighbor, dark & light bg columns,
    with idle-0 at the front of Big Cat rows as 1:1 scale reference."""
    f_title = restore.load_font(30, bold=True)
    f_row = restore.load_font(22, bold=True)
    f_sub = restore.load_font(16, bold=False)

    pad = 16
    row_header_h = 44
    label_h = 30
    title_h = 68

    rendered_rows = []
    max_w = 0
    for spec in rows_spec:
        title = spec["title"]
        frames = spec["frames"]
        is_big = spec["who"] == "big"
        show_items = ([("ref: idle-0", idle0)] if is_big else []) + list(frames)

        cell_w = max(im.width for _, im in show_items) * scale + 16
        cell_h = max(im.height for _, im in show_items) * scale + 16

        group_w = len(show_items) * (cell_w + pad) + pad
        row_w = group_w * 2 + pad * 2
        row_h = row_header_h + cell_h + label_h + pad
        max_w = max(max_w, row_w)

        row_img = Image.new("RGB", (row_w, row_h), (22, 20, 32))
        draw = ImageDraw.Draw(row_img)
        draw.rectangle([0, 0, row_w, row_header_h], fill=(38, 34, 58))
        draw.text((pad, 9), title, fill=(248, 242, 255), font=f_row)

        for g_idx, (bg_name, bg_col) in enumerate([
            ("深色背景", (28, 26, 40)),
            ("浅色背景", (236, 238, 245)),
        ]):
            gx0 = pad + g_idx * (group_w + pad)
            for i, (flabel, sp) in enumerate(show_items):
                x0 = gx0 + i * (cell_w + pad)
                y0 = row_header_h + 6
                draw.rectangle([x0, y0, x0 + cell_w, y0 + cell_h], fill=bg_col, outline=(96, 88, 132), width=2)
                up = sp.convert("RGBA").resize((sp.width * scale, sp.height * scale), Image.NEAREST)
                px = x0 + (cell_w - up.width) // 2
                py = y0 + cell_h - up.height - 4
                row_img.paste(up, (px, py), up)
                bl_y = py + (spec["baseline"] if flabel != "ref: idle-0" else 121) * scale + scale // 2
                draw.line([(x0, bl_y), (x0 + 12, bl_y)], fill=(255, 110, 140), width=2)
                draw.line([(x0 + cell_w - 12, bl_y), (x0 + cell_w, bl_y)], fill=(255, 110, 140), width=2)
                draw.text((x0 + 4, y0 + cell_h + 4), f"{flabel} ({bg_name[:2]})", fill=(210, 204, 235), font=f_sub)

        rendered_rows.append(row_img)

    total_h = title_h + sum(r.height + pad for r in rendered_rows) + pad
    canvas = Image.new("RGB", (max_w, total_h), (16, 14, 24))
    draw = ImageDraw.Draw(canvas)
    draw.text(
        (pad, 16),
        f"Task A3 其余姿势还原审查总览（{scale}× 最近邻 · 左深色/右浅色双背景 · 左侧附 idle-0 同比例参照）",
        fill=(248, 242, 255),
        font=f_title,
    )
    cy = title_h
    for r in rendered_rows:
        canvas.paste(r, (0, cy))
        cy += r.height + pad

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return out_path


def run_all(debug: bool = False):
    BIG_DIR.mkdir(parents=True, exist_ok=True)
    MINI_DIR.mkdir(parents=True, exist_ok=True)
    ANIM_DIR.mkdir(parents=True, exist_ok=True)

    idle0 = Image.open(BIG_DIR / "idle-0.png").convert("RGBA")
    review_rows = []

    # -------------------------------------------------------------------------
    # BIG 1: sulk (B6 小性子背对) — BV1jdyyzUEsb @ 05.8s, 06.6s (4.00x, bright_bg)
    # -------------------------------------------------------------------------
    sulk_specs = [
        ("005.8", (280, 180, 610, 710), 22, [(0, 16, 26, 40), (69, 55, 84, 96)], [(38, 118), (38, 124)]),
        ("006.6", (280, 180, 610, 710), 22, [(0, 22, 18, 56), (56, 16, 78, 42), (68, 55, 84, 96)], [(38, 118), (38, 124)]),
    ]
    sulk_frames = []
    for idx, (ts, roi, ptop, pre_r, seeds) in enumerate(sulk_specs):
        rgba, _ = restore_single_frame(
            FRAMES_DIR / "BV1jdyyzUEsb" / f"{ts}.png",
            roi=roi,
            mode="bright_bg",
            fixed_scale=4.0,
            protect_rows_top=ptop,
            pre_clear_rects=pre_r,
            pocket_seeds=seeds,
            debug_tag=f"big_sulk_{idx}" if debug else None,
        )
        sulk_frames.append(rgba)
    sulk_w = 87
    sulk_placed = [place_on_canvas(f, sulk_w, 122, baseline=121) for f in sulk_frames]
    for i, sp in enumerate(sulk_placed):
        sp.save(BIG_DIR / f"sulk-{i}.png")
    build_anim_gif(sulk_placed, ANIM_DIR / "big-sulk@8x.gif", scale=8, frame_ms=500)
    review_rows.append({
        "who": "big", "anim": "sulk", "baseline": 121,
        "title": f"big / sulk（B6 小性子背对 · BV1jd 05.8s, 06.6s · {sulk_w}×122 baseline=121 · 500ms）",
        "frames": [(f"sulk-{i}", sp) for i, sp in enumerate(sulk_placed)],
    })

    # -------------------------------------------------------------------------
    # BIG 2: wave_oh (B7 惊呼招手) — BV1241GzGEru @ 02.6s, 02.8s (4.20x, dark_bg)
    # -------------------------------------------------------------------------
    wave_frames = []
    for idx, ts in enumerate(["002.6", "002.8"]):
        rgba, _ = restore_single_frame(
            FRAMES_DIR / "BV1241GzGEru" / f"{ts}.png",
            roi=(125, 485, 535, 1105),
            mode="dark_bg",
            coarse_min=3.8, coarse_max=4.6,
            protect_rows_top=14,
            pre_clear_rects=[(88, 76, 100, 150)],
            pocket_seeds=[(48, 122), (48, 132), (16, 102)],
            debug_tag=f"big_wave_{idx}" if debug else None,
        )
        wave_frames.append(rgba)
    wave_w = max(92, max(f.getbbox()[2] - f.getbbox()[0] for f in wave_frames))
    wave_h = max(130, max(f.getbbox()[3] - f.getbbox()[1] for f in wave_frames) + 2)
    wave_bl = wave_h - 1
    wave_placed = [
        place_on_canvas(wave_frames[0], wave_w, wave_h, baseline=wave_bl, dy=0),
        place_on_canvas(wave_frames[1], wave_w, wave_h, baseline=wave_bl, dy=-2),
    ]
    for i, sp in enumerate(wave_placed):
        sp.save(BIG_DIR / f"wave_oh-{i}.png")
    build_anim_gif(wave_placed, ANIM_DIR / "big-wave_oh@8x.gif", scale=8, frame_ms=200)
    review_rows.append({
        "who": "big", "anim": "wave_oh", "baseline": wave_bl,
        "title": f"big / wave_oh（B7 惊呼招手 · BV1241 02.6s, 02.8s · {wave_w}×{wave_h} baseline={wave_bl} · 200ms）",
        "frames": [(f"wave_oh-{i}", sp) for i, sp in enumerate(wave_placed)],
    })

    # -------------------------------------------------------------------------
    # BIG 3: cheer (B8 开心夸夸 — 03.2s/08.0s 鼓掌循环 + 06.8s 竖拇指)
    # -------------------------------------------------------------------------
    cheer_specs = [
        ("003.2", (150, 485, 535, 1095), 3.9, 4.6, 14, [(82, 82, 100, 150)], [(45, 122), (45, 132), (77, 68)]),
        ("008.0", (150, 485, 535, 1095), 3.8, 4.5, 10, [(0, 102, 12, 150), (85, 92, 100, 150)], [(49, 126), (49, 136), (16, 80), (77, 74)]),
        ("006.8", (140, 520, 535, 1155), 4.0, 4.8, 16, [(0, 92, 16, 150), (82, 92, 100, 150), (0, 135, 100, 150)], [(44, 122)]),
    ]
    cheer_frames = []
    for idx, (ts, roi, smin, smax, ptop, pre_r, seeds) in enumerate(cheer_specs):
        rgba, _ = restore_single_frame(
            FRAMES_DIR / "BV1241GzGEru" / f"{ts}.png",
            roi=roi,
            mode="dark_bg",
            coarse_min=smin, coarse_max=smax,
            protect_rows_top=ptop,
            pre_clear_rects=pre_r,
            pocket_seeds=seeds,
            debug_tag=f"big_cheer_{idx}" if debug else None,
        )
        cheer_frames.append(rgba)
    cheer_w = max(92, max(f.getbbox()[2] - f.getbbox()[0] for f in cheer_frames))
    cheer_h = max(130, max(f.getbbox()[3] - f.getbbox()[1] for f in cheer_frames))
    cheer_bl = cheer_h - 1
    cheer_placed = [
        place_on_canvas(cheer_frames[0], cheer_w, cheer_h, baseline=cheer_bl),
        place_on_canvas(cheer_frames[1], cheer_w, cheer_h, baseline=cheer_bl),
        place_on_canvas(cheer_frames[2], cheer_w, cheer_h, baseline=cheer_bl),
    ]
    for i, sp in enumerate(cheer_placed):
        sp.save(BIG_DIR / f"cheer-{i}.png")
    build_anim_gif(
        [cheer_placed[0], cheer_placed[1], cheer_placed[0], cheer_placed[1], cheer_placed[2], cheer_placed[2]],
        ANIM_DIR / "big-cheer@8x.gif",
        scale=8, frame_ms=220,
    )
    review_rows.append({
        "who": "big", "anim": "cheer", "baseline": cheer_bl,
        "title": f"big / cheer（B8 开心夸夸 · BV1241 03.2s, 08.0s 鼓掌 + 06.8s 竖拇指 · {cheer_w}×{cheer_h} baseline={cheer_bl} · 220ms）",
        "frames": [(f"cheer-{i}", sp) for i, sp in enumerate(cheer_placed)],
    })

    # -------------------------------------------------------------------------
    # BIG 4: shocked (B9 惊呆) — BV1jdyyzUEsb @ 28.6s, 29.0s (4.00x, bright_bg)
    # -------------------------------------------------------------------------
    shck_frames = []
    for idx, ts in enumerate(["028.6", "029.0"]):
        rgba, _ = restore_single_frame(
            FRAMES_DIR / "BV1jdyyzUEsb" / f"{ts}.png",
            roi=(96, 170, 470, 705),
            mode="bright_bg",
            fixed_scale=4.0,
            protect_rows_top=8,
            pre_clear_rects=[(0, 0, 14, 70), (0, 32, 26, 40), (87, 0, 95, 76), (78, 108, 95, 136)],
            pocket_seeds=[(54, 114), (54, 124), (20, 20), (80, 20)],
            debug_tag=f"big_shocked_{idx}" if debug else None,
        )
        shck_frames.append(rgba)
    shck_w = max(92, max(f.getbbox()[2] - f.getbbox()[0] for f in shck_frames) + 2)
    shck_h = max(124, max(f.getbbox()[3] - f.getbbox()[1] for f in shck_frames))
    shck_bl = shck_h - 1
    shck_placed = [
        place_on_canvas(shck_frames[0], shck_w, shck_h, baseline=shck_bl, dx=0),
        place_on_canvas(shck_frames[1], shck_w, shck_h, baseline=shck_bl, dx=1),
    ]
    for i, sp in enumerate(shck_placed):
        sp.save(BIG_DIR / f"shocked-{i}.png")
    build_anim_gif(shck_placed, ANIM_DIR / "big-shocked@8x.gif", scale=8, frame_ms=120)
    review_rows.append({
        "who": "big", "anim": "shocked", "baseline": shck_bl,
        "title": f"big / shocked（B9 惊呆 · BV1jd 28.6s, 29.0s · {shck_w}×{shck_h} baseline={shck_bl} · 120ms）",
        "frames": [(f"shocked-{i}", sp) for i, sp in enumerate(shck_placed)],
    })

    # -------------------------------------------------------------------------
    # BIG 5: cry (B10 哭哭) — BV1241GzGEru @ 11.0s, 11.4s, 11.8s + 12.2s shoe graft
    # -------------------------------------------------------------------------
    cry_full_122, _ = restore_single_frame(
        FRAMES_DIR / "BV1241GzGEru" / "012.2.png",
        roi=(150, 520, 540, 1150),
        mode="dark_bg",
        coarse_min=4.6, coarse_max=5.8,
        protect_rows_top=10,
        pre_clear_rects=[(64, 72, 80, 130), (62, 104, 76, 122), (38, 100, 42, 122)],
        pocket_seeds=[(39, 106), (39, 115)],
        debug_tag="big_cry_full122" if debug else None,
    )
    cry_uppers = []
    for idx, (ts, smin, smax) in enumerate([("011.0", 8.1, 9.1), ("011.4", 8.5, 9.5), ("011.8", 8.9, 9.9)]):
        rgba, _ = restore_single_frame(
            FRAMES_DIR / "BV1241GzGEru" / f"{ts}.png",
            roi=(0, 220, 720, 1280),
            mode="dark_bg",
            coarse_min=smin, coarse_max=smax,
            protect_rows_top=4,
            pre_clear_rects=[(52, 100, 90, 140)],
            pocket_seeds=[(41, 108)],
            debug_tag=f"big_cry_{idx}" if debug else None,
        )
        cry_uppers.append(rgba)
    cry_w = max(87, max(f.getbbox()[2] - f.getbbox()[0] for f in cry_uppers + [cry_full_122]))
    cry_placed = [graft_cry_shoes(u, cry_full_122, cry_w, 122, baseline=121, target_top_y=3) for u in cry_uppers]
    # Clear narrow floor shadow strip strictly between socks (x=42..44) on grafted cry frames
    cry_placed = [clean_orphans_and_keep_main(clear_rect(sp, (42, 105, 45, 113))) for sp in cry_placed]
    for i, sp in enumerate(cry_placed):
        sp.save(BIG_DIR / f"cry-{i}.png")
    build_anim_gif(cry_placed, ANIM_DIR / "big-cry@8x.gif", scale=8, frame_ms=220)
    review_rows.append({
        "who": "big", "anim": "cry", "baseline": 121,
        "title": f"big / cry（B10 哭哭 · BV1241 11.0s, 11.4s, 11.8s + 12.2s补鞋底 · {cry_w}×122 baseline=121 · 220ms）",
        "frames": [(f"cry-{i}", sp) for i, sp in enumerate(cry_placed)],
    })

    # -------------------------------------------------------------------------
    # BIG 6: dragged (B13 被拖拽) — BV1jdyyzUEsb @ 17.5s (4.00x, bright_bg) + kicking alt
    # -------------------------------------------------------------------------
    drag0_raw, _ = restore_single_frame(
        FRAMES_DIR / "BV1jdyyzUEsb" / "017.5.png",
        roi=(100, 180, 488, 660),
        mode="bright_bg",
        fixed_scale=4.0,
        protect_rows_top=4,
        pre_clear_rects=[(0, 0, 24, 52), (0, 52, 18, 120), (84, 0, 98, 28)],
        pocket_seeds=[(24, 10), (80, 10), (48, 98), (74, 105)],
        debug_tag="big_drag_0" if debug else None,
    )
    drag_w = max(92, drag0_raw.getbbox()[2] - drag0_raw.getbbox()[0] + 2)
    drag0 = place_on_canvas(drag0_raw, drag_w, 122, baseline=118)
    drag1 = make_dragged_kick_alt(drag0)
    drag_placed = [drag0, drag1]
    for i, sp in enumerate(drag_placed):
        sp.save(BIG_DIR / f"dragged-{i}.png")
    build_anim_gif(drag_placed, ANIM_DIR / "big-dragged@8x.gif", scale=8, frame_ms=140)
    review_rows.append({
        "who": "big", "anim": "dragged", "baseline": 118,
        "title": f"big / dragged（B13 被拖拽 · BV1jd 17.5s + 悬空蹬腿交替帧 · {drag_w}×122 baseline=118 · 140ms）",
        "frames": [(f"dragged-{i}", sp) for i, sp in enumerate(drag_placed)],
    })

    # -------------------------------------------------------------------------
    # MINI 1: idle — BV1241GzGEru @ 02.6s (4.21x) + STYLE.md 1px breathe (48x64, baseline=62)
    # -------------------------------------------------------------------------
    m_idle_raw, _ = restore_single_frame(
        FRAMES_DIR / "BV1241GzGEru" / "002.6.png",
        roi=(485, 830, 710, 1125),
        mode="dark_bg",
        coarse_min=3.9, coarse_max=4.5,
        pre_clear_rects=[(0, 0, 18, 14), (0, 14, 8, 28), (41, 0, 54, 14), (47, 14, 54, 72), (44, 62, 54, 72)],
        pocket_seeds=[(24, 60), (2, 55)],
        debug_tag="mini_idle_0" if debug else None,
    )
    m_idle0 = place_on_canvas(m_idle_raw, 48, 64, baseline=62, force_exact_canvas=True)
    m_idle1 = restore.make_breathe_frame(m_idle0, drop_row=44)
    m_idle_placed = [m_idle0, m_idle1]
    for i, sp in enumerate(m_idle_placed):
        sp.save(MINI_DIR / f"idle-{i}.png")
    build_anim_gif(m_idle_placed, ANIM_DIR / "mini-idle@8x.gif", scale=8, frame_ms=650)
    review_rows.append({
        "who": "mini", "anim": "idle", "baseline": 62,
        "title": "mini / idle（小氖猫·待机 · BV1241 02.6s + 呼吸帧 · 48×64 baseline=62 · 650ms）",
        "frames": [(f"idle-{i}", sp) for i, sp in enumerate(m_idle_placed)],
    })

    # -------------------------------------------------------------------------
    # MINI 2: work — BV1241GzGEru @ 01.6s (4.27x) + subtle clipboard/torso bob (48x64, baseline=62)
    # -------------------------------------------------------------------------
    m_work_raw, _ = restore_single_frame(
        FRAMES_DIR / "BV1241GzGEru" / "001.6.png",
        roi=(490, 830, 715, 1125),
        mode="dark_bg",
        coarse_min=3.9, coarse_max=4.6,
        pre_clear_rects=[(0, 0, 14, 18), (38, 0, 54, 15), (45, 15, 54, 72)],
        pocket_seeds=[(2, 55)],
        debug_tag="mini_work_0" if debug else None,
    )
    m_work0 = place_on_canvas(m_work_raw, 48, 64, baseline=62, force_exact_canvas=True)
    m_work1 = restore.make_breathe_frame(m_work0, drop_row=42)
    m_work_placed = [m_work0, m_work1]
    for i, sp in enumerate(m_work_placed):
        sp.save(MINI_DIR / f"work-{i}.png")
    build_anim_gif(m_work_placed, ANIM_DIR / "mini-work@8x.gif", scale=8, frame_ms=320)
    review_rows.append({
        "who": "mini", "anim": "work", "baseline": 62,
        "title": "mini / work（小氖猫·干活记事板 · BV1241 01.6s + 翻板微动 · 48×64 baseline=62 · 320ms）",
        "frames": [(f"work-{i}", sp) for i, sp in enumerate(m_work_placed)],
    })

    # -------------------------------------------------------------------------
    # MINI 3: shocked — BV1241GzGEru @ 19.2s, 19.3s hop, 19.6s (48x64, baseline=62)
    # -------------------------------------------------------------------------
    m_shck_specs = [
        ("019.2", (215, 760, 540, 1200), 6.1, 6.8, 0, [(20, 0, 29, 12)], 0),
        ("019.3", (215, 710, 540, 1150), 6.2, 6.9, 0, [(20, 0, 29, 10)], -3),
        ("019.6", (215, 740, 550, 1200), 6.4, 7.1, 0, [(45, 0, 56, 30), (0, 57, 56, 70)], 0),
    ]
    m_shck_placed = []
    for idx, (ts, roi, smin, smax, ptop, pre_r, dy) in enumerate(m_shck_specs):
        rgba, _ = restore_single_frame(
            FRAMES_DIR / "BV1241GzGEru" / f"{ts}.png",
            roi=roi,
            mode="dark_bg",
            coarse_min=smin, coarse_max=smax,
            protect_rows_top=ptop,
            pre_clear_rects=pre_r,
            debug_tag=f"mini_shocked_{idx}" if debug else None,
        )
        m_shck_placed.append(place_on_canvas(rgba, 48, 64, baseline=62, dy=dy, force_exact_canvas=True))
    for i, sp in enumerate(m_shck_placed):
        sp.save(MINI_DIR / f"shocked-{i}.png")
    build_anim_gif(m_shck_placed, ANIM_DIR / "mini-shocked@8x.gif", scale=8, frame_ms=160)
    review_rows.append({
        "who": "mini", "anim": "shocked", "baseline": 62,
        "title": "mini / shocked（小氖猫·震惊心虚 · BV1241 19.2s, 19.3s惊跳, 19.6s · 48×64 baseline=62 · 160ms）",
        "frames": [(f"shocked-{i}", sp) for i, sp in enumerate(m_shck_placed)],
    })

    # Build review-a3.png & validate every generated sprite
    build_review_sheet(review_rows, idle0, REVIEW_PATH, scale=8)

    all_pngs = sorted(list(BIG_DIR.glob("*.png")) + list(MINI_DIR.glob("*.png")))
    all_pngs = [p for p in all_pngs if not p.name.startswith(("compare-", "_"))]
    all_pass = True
    for p in all_pngs:
        r = sprite_check.check_sprite(p, max_colors=48)
        if not r["pass"]:
            all_pass = False
        status = "PASS" if r["pass"] else "FAIL"
        print(
            f"[{status}] {p} size={r['size'][0]}x{r['size'][1]} "
            f"bbox={r['bbox_size'][0]}x{r['bbox_size'][1]} baseline={r['baseline']} "
            f"alpha_err={r['non_binary_alpha_px']} orphan={r['orphan_px']} "
            f"colors={r['color_count']}/48 comp={len(r['components_8'])}"
        )

    print(f"\nReview sheet saved: {REVIEW_PATH}")
    print(f"All checks passed: {all_pass} ({len(all_pngs)} sprites)")
    return 0 if all_pass else 1


def main():
    parser = argparse.ArgumentParser(description="Restore all Task A3 sprites from reference videos.")
    parser.add_argument("--debug", action="store_true", help="Save intermediate ds/seg PNGs")
    args = parser.parse_args()
    sys.exit(run_all(debug=args.debug))


if __name__ == "__main__":
    main()
