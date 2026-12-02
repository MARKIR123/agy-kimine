"""Character model-sheet turnaround builder and height-line alignment verifier."""

import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

TOOLS_DIR = Path(__file__).resolve().parents[1]
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from .palette import load_palette  # noqa: E402


# Canonical Neon Cat (87x130, baseline=129) landmark height lines: (key, label, y_row)
DEFAULT_HEIGHT_LINES: List[Tuple[str, str, int]] = [
    ("ahoge_top",   "y=1   Ahoge",      1),
    ("ear_tip",     "y=12  Ear Tip",    12),
    ("crown_top",   "y=15  Crown",      15),
    ("eye_line",    "y=48  Eyes",       48),
    ("chin",        "y=60  Chin",       60),
    ("shoulder",    "y=65  Shoulder",   65),
    ("waist_bow",   "y=75  Waist/Bow",  75),
    ("skirt_hem",   "y=104 Skirt Hem",  104),
    ("sock_top",    "y=111 Sock Top",   111),
    ("shoe_bottom", "y=129 Shoe Base",  129),
]


def measure_view_extents(im: Image.Image) -> Dict[str, int]:
    """Measure key verifiable silhouette row landmarks (top/ahoge_top, bottom/shoe_bottom) on a sprite."""
    arr = np.array(im.convert("RGBA"), dtype=np.uint8)
    a = arr[..., 3] > 0
    ys, xs = np.where(a)
    if len(ys) == 0:
        raise ValueError("View sprite has 0 opaque pixels")
    return {
        "ahoge_top": int(ys.min()),
        "shoe_bottom": int(ys.max()),
        "bbox_w": int(xs.max() - xs.min() + 1),
        "bbox_h": int(ys.max() - ys.min() + 1),
    }


def check_height_alignment(
    views: Dict[str, Image.Image],
    ref_view: str = "front",
    max_diff: int = 1,
    custom_landmarks: Optional[Dict[str, Dict[str, int]]] = None,
) -> Tuple[bool, List[Dict]]:
    """
    Verify all views share identical canvas dimensions and that every comparable
    landmark height line aligns within `<= max_diff` pixels (default 1 px) of `ref_view`.

    Returns `(all_ok, report_rows)`.
    """
    if ref_view not in views:
        raise ValueError(f"Reference view {ref_view!r} missing from views={list(views.keys())}")

    ref_im = views[ref_view]
    ref_size = ref_im.size
    ref_ext = measure_view_extents(ref_im)
    if custom_landmarks and ref_view in custom_landmarks:
        ref_ext.update(custom_landmarks[ref_view])

    rows: List[Dict] = []
    all_ok = True

    for vname, vim in views.items():
        if vname == ref_view:
            continue
        if vim.size != ref_size:
            all_ok = False
            rows.append({
                "view": vname,
                "landmark": "canvas_size",
                "ref_y": ref_size[1],
                "view_y": vim.size[1],
                "diff": abs(vim.size[1] - ref_size[1]),
                "ok": False,
                "error": f"canvas size {vim.size} != {ref_size}",
            })
            continue

        ext = measure_view_extents(vim)
        if custom_landmarks and vname in custom_landmarks:
            ext.update(custom_landmarks[vname])

        check_keys = [k for k in ("ahoge_top", "shoe_bottom") if k in ref_ext and k in ext]
        if custom_landmarks and vname in custom_landmarks:
            for k in custom_landmarks[vname].keys():
                if k in ref_ext and k not in check_keys:
                    check_keys.append(k)

        for key in check_keys:
            ry = int(ref_ext[key])
            vy = int(ext[key])
            diff = abs(vy - ry)
            ok = diff <= max_diff
            if not ok:
                all_ok = False
            rows.append({
                "view": vname,
                "landmark": key,
                "ref_y": ry,
                "view_y": vy,
                "diff": diff,
                "ok": ok,
            })

    return all_ok, rows


def _load_font(size: int) -> ImageFont.ImageFont:
    for fname in ("consola.ttf", "arial.ttf", "DejaVuSansMono.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(fname, size)
        except Exception:
            pass
    return ImageFont.load_default()


def build_turnaround_sheets(
    front_path: Path,
    back_path: Path,
    out_dir: Path,
    side_path: Optional[Path] = None,
    side_label: Optional[str] = None,
    gap_native: int = 8,
    scale: int = 8,
    max_align_diff: int = 1,
    strict_align: bool = True,
    height_lines: Sequence[Tuple[str, str, int]] = DEFAULT_HEIGHT_LINES,
) -> Dict:
    """
    Generate the three standard model-sheet images under `out_dir`:
      1. `turnaround-native.png` : Front | Side (or blank placeholder slot) | Back native pixels, 8px gap, transparent bg
      2. `turnaround-gen.png`    : Same views at 8x on pure solid #FFFFFF white bg, ZERO lines/text
      3. `turnaround-8x.png`     : 8x white-bg design sheet with horizontal height guides, right-side
                                   2x detail callouts (16x native), and bottom palette swatches + hex
    """
    front = Image.open(front_path).convert("RGBA")
    back = Image.open(back_path).convert("RGBA")
    vw, vh = front.size
    views_ordered: List[Tuple[str, Optional[Image.Image]]] = [("front", front)]
    views_map: Dict[str, Image.Image] = {"front": front}
    if side_path is not None:
        side = Image.open(side_path).convert("RGBA")
        views_ordered.append(("side", side))
        views_map["side"] = side
    else:
        views_ordered.append(("side", None))
    views_ordered.append(("back", back))
    views_map["back"] = back

    align_ok, align_rows = check_height_alignment(views_map, ref_view="front", max_diff=max_align_diff)
    if strict_align and not align_ok:
        bad = [r for r in align_rows if not r["ok"]]
        details = "; ".join(
            f"{r['view']}.{r['landmark']}: {r['view_y']} vs front {r['ref_y']} (diff={r['diff']}px > {max_align_diff}px)"
            for r in bad
        )
        raise ValueError(f"Model sheet height-line alignment failed: {details}")

    n_views = len(views_ordered)
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. turnaround-native.png (transparent background, 8px gap; omitted side stays transparent slot)
    nat_w = n_views * vw + (n_views - 1) * gap_native
    nat_h = vh
    native_sheet = Image.new("RGBA", (nat_w, nat_h), (0, 0, 0, 0))
    for i, (_, vim) in enumerate(views_ordered):
        if vim is not None:
            native_sheet.alpha_composite(vim, (i * (vw + gap_native), 0))
    p_native = out_dir / "turnaround-native.png"
    native_sheet.save(p_native)

    # 2. turnaround-gen.png (8x pure solid #FFFFFF white bg, padding, ZERO annotations/lines/text)
    pad_nat = 6
    gen_views = [vim for _, vim in views_ordered if vim is not None]
    gen_nat_w = len(gen_views) * vw + (len(gen_views) - 1) * gap_native
    gen_sheet_nat = Image.new("RGBA", (gen_nat_w, nat_h), (0, 0, 0, 0))
    for i, vim in enumerate(gen_views):
        gen_sheet_nat.alpha_composite(vim, (i * (vw + gap_native), 0))
    gen_up = Image.new("RGBA", ((gen_nat_w + pad_nat * 2) * scale, (nat_h + pad_nat * 2) * scale), (255, 255, 255, 255))
    gen_up.alpha_composite(gen_sheet_nat.resize((gen_nat_w * scale, nat_h * scale), Image.NEAREST), (pad_nat * scale, pad_nat * scale))
    p_gen = out_dir / "turnaround-gen.png"
    gen_up.convert("RGB").save(p_gen)

    nat_up = native_sheet.resize((nat_w * scale, nat_h * scale), Image.NEAREST)

    # 3. turnaround-8x.png (annotated 8x model sheet with height lines, 2x detail callouts, bottom palette)
    f_title = _load_font(22)
    f_sub = _load_font(15)
    f_lbl = _load_font(13)
    f_hex = _load_font(12)

    left_margin = 168
    top_margin = 56
    turn_w = nat_w * scale
    turn_h = vh * scale

    # Right-side detail callout boxes (2x over 8x = 16x native!)
    # Each callout: (label, source_img, crop_box_native (x0,y0,x1,y1))
    callout_specs = [
        ("Ahoge (front)",    front, (31, 0, 48, 17)),
        ("Cat Ear (front)",  front, (14, 10, 34, 28)),
        ("Hair Bun (front)", front, (7, 23, 25, 42)),
        ("Back Bow (back)",  back,  (23, 64, 65, 92)),
        ("Tail Root (back)", back,  (44, 92, 84, 118)),
        ("Shoes (front)",    front, (26, 108, 62, 130)),
    ]
    call_cols = 2
    call_rows = (len(callout_specs) + call_cols - 1) // call_cols
    call_box_w = 240
    call_box_h = 220
    call_gap = 18
    right_panel_w = call_cols * call_box_w + (call_cols + 1) * call_gap + 24

    # Bottom palette swatches (extract unique opaque colors from front idle-0 sorted by count)
    f_arr = np.array(front, dtype=np.uint8)
    f_op = f_arr[f_arr[..., 3] > 0][:, :3]
    ucols, ucnts = np.unique(f_op, axis=0, return_counts=True)
    order = np.argsort(-ucnts)
    pal_list = [tuple(int(v) for v in ucols[i]) for i in order]

    # Check if back/side introduced any extra colors not in front
    front_set = set(pal_list)
    for vname, vim in views_ordered:
        if vname == "front" or vim is None:
            continue
        va = np.array(vim, dtype=np.uint8)
        vop = va[va[..., 3] > 0][:, :3]
        for c in np.unique(vop, axis=0).tolist():
            ct = tuple(int(v) for v in c)
            if ct not in front_set:
                front_set.add(ct)
                pal_list.append(ct)

    swatch_w = 88
    swatch_h = 42
    swatch_gap = 8
    total_w = left_margin + turn_w + 28 + right_panel_w
    swatches_per_row = max(1, (total_w - 40) // (swatch_w + swatch_gap))
    pal_rows = (len(pal_list) + swatches_per_row - 1) // swatches_per_row
    bottom_panel_h = 46 + pal_rows * (swatch_h + swatch_gap) + 20

    main_area_h = max(turn_h + 44, call_rows * (call_box_h + call_gap) + 56)
    total_h = top_margin + main_area_h + bottom_panel_h

    sheet = Image.new("RGBA", (total_w, total_h), (255, 255, 255, 255))
    draw = ImageDraw.Draw(sheet)

    # Header bar
    view_names_str = " | ".join(v.upper() for v, _ in views_ordered)
    draw.rectangle([0, 0, total_w, 42], fill=(27, 20, 46, 255))
    draw.text(
        (16, 10),
        f"Neon Cat Character Model Sheet ({scale}x)  |  {view_names_str}  |  Canvas {vw}x{vh}, Baseline 129",
        fill=(253, 250, 255, 255),
        font=f_title,
    )

    # View column headers
    for i, (vname, vim) in enumerate(views_ordered):
        vx = left_margin + i * (vw + gap_native) * scale
        if vname == "side":
            col_hdr = side_label or (f"SIDE ({vw}x{vh})" if vim is not None else "SIDE (TBD placeholder)")
        else:
            col_hdr = f"{vname.upper()} ({vw}x{vh})"
        draw.text((vx + 6, top_margin - 2), col_hdr, fill=(41, 35, 78, 255), font=f_sub)

    sprite_y0 = top_margin + 22
    # Draw subtle horizontal height guide lines behind sprites
    line_x1 = left_margin + turn_w + 8
    for _, lbl, y_row in height_lines:
        if 0 <= y_row < vh:
            gy = sprite_y0 + y_row * scale + scale // 2
            draw.line([(left_margin - 8, gy), (line_x1, gy)], fill=(198, 204, 222, 255), width=1)
            draw.text((10, gy - 7), lbl, fill=(76, 82, 108, 255), font=f_lbl)

    # Composite turnaround views crisp 8x on top of guide lines; draw clean placeholder box if side is None
    sheet.alpha_composite(nat_up, (left_margin, sprite_y0))
    for i, (vname, vim) in enumerate(views_ordered):
        if vim is None:
            vx = left_margin + i * (vw + gap_native) * scale
            draw.rectangle(
                [vx + 8, sprite_y0 + 8, vx + vw * scale - 8, sprite_y0 + vh * scale - 8],
                outline=(176, 182, 206, 255),
                width=2,
            )
            draw.text(
                (vx + vw * scale // 2 - 72, sprite_y0 + vh * scale // 2 - 10),
                "SIDE VIEW (TBD)",
                fill=(130, 136, 162, 255),
                font=f_sub,
            )

    # Draw right-side 2x detail callout panel
    rx0 = left_margin + turn_w + 32
    draw.line([(rx0 - 14, top_margin), (rx0 - 14, top_margin + main_area_h - 10)], fill=(216, 220, 232, 255), width=2)
    draw.text((rx0, top_margin - 2), "Detail Callouts (2x Zoom / 16x Native)", fill=(41, 35, 78, 255), font=f_sub)

    for idx, (clbl, src_im, box) in enumerate(callout_specs):
        r, c = divmod(idx, call_cols)
        bx = rx0 + c * (call_box_w + call_gap)
        by = sprite_y0 + r * (call_box_h + call_gap)
        draw.rectangle([bx, by, bx + call_box_w - 1, by + call_box_h - 1], fill=(248, 249, 253, 255), outline=(188, 194, 214, 255), width=2)
        draw.text((bx + 8, by + 6), clbl, fill=(41, 35, 78, 255), font=f_lbl)
        crop = src_im.crop(box)
        # Fit at up to 2x of 8x (=16x native, integer nearest-neighbor!)
        inner_w = call_box_w - 16
        inner_h = call_box_h - 34
        z = min(scale * 2, max(1, inner_w // max(1, crop.width)), max(1, inner_h // max(1, crop.height)))
        up_c = crop.resize((crop.width * z, crop.height * z), Image.NEAREST)
        ox = bx + (call_box_w - up_c.width) // 2
        oy = by + 26 + (inner_h - up_c.height) // 2
        sheet.alpha_composite(up_c, (ox, oy))

    # Bottom palette swatch bar
    py0 = top_margin + main_area_h + 6
    draw.line([(16, py0 - 6), (total_w - 16, py0 - 6)], fill=(216, 220, 232, 255), width=2)
    draw.text((16, py0 + 2), f"Palette ({len(pal_list)} colors, idle-0 locked)", fill=(41, 35, 78, 255), font=f_sub)
    sy_start = py0 + 28
    for idx, (r, g, b) in enumerate(pal_list):
        row, col = divmod(idx, swatches_per_row)
        sx = 16 + col * (swatch_w + swatch_gap)
        sy = sy_start + row * (swatch_h + swatch_gap)
        draw.rectangle([sx, sy, sx + swatch_w - 1, sy + 22], fill=(r, g, b, 255), outline=(140, 146, 168, 255), width=1)
        draw.text((sx + 4, sy + 25), f"#{r:02x}{g:02x}{b:02x}", fill=(48, 52, 72, 255), font=f_hex)

    p_8x = out_dir / "turnaround-8x.png"
    sheet.convert("RGB").save(p_8x)

    return {
        "views": [v for v, _ in views_ordered],
        "align_ok": align_ok,
        "align_rows": align_rows,
        "palette_count": len(pal_list),
        "outputs": {
            "native": str(p_native),
            "sheet_8x": str(p_8x),
            "gen_8x": str(p_gen),
        },
    }
