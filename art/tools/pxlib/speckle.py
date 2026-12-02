"""
Compression speckle / chroma-bleed detector (read-only annotation & preview).

Targets h264 yuv420p chroma bleeding and low-bitrate ringing artifacts along
dark outlines and hair/skin edges while whitelisting known CHARACTER.md role
colors (outlines, heterochromia irises, gold trim, star hairpin) and intentional
horizontally symmetric pixel details.
"""

import json
from collections import Counter, deque
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .eyewhite import DEFAULT_EYE_WHITE_RGB, hex_to_rgb
from .whites import clean_whites

# Whitelist from art/CHARACTER.md (39-color idle-0 palette role table)
OUTLINE_HEX: Set[str] = {
    "#1b142e",  # primary 1px dark outline & eyelashes
    "#29234e",  # secondary dark navy outline / skirt shadow
    "#34234e",  # warm dark purple shadow
    "#3a346c",  # navy dress / soft brows
}

IRIS_HEX: Set[str] = {
    "#6e1c42",
    "#c62a6c",
    "#f46a9e",
    "#98561c",
    "#e89e2c",
    "#ffda60",
}

PROTECTED_ROLE_HEX: Set[str] = IRIS_HEX | {
    # Gold skirt/sleeve/hairpin trim & stars
    "#c69e4c",
    "#f6d87a",
    # Star hairpin cyan/blue highlights (also tear glint)
    "#76b2f8",
    "#9ae8ff",
}


def rgb_to_hex(rgb: Tuple[int, int, int]) -> str:
    return f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}"


def _hex_to_rgb(h: str) -> Tuple[int, int, int]:
    s = h.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


def _rgb_dist(a: Tuple[int, int, int], b: Tuple[int, int, int]) -> float:
    return float(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) ** 0.5)


def _luma(rgb: Tuple[int, int, int]) -> float:
    return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]


def _load_font(size: int) -> ImageFont.ImageFont:
    for fname in ("consola.ttf", "arial.ttf", "DejaVuSansMono.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(fname, size)
        except Exception:
            pass
    return ImageFont.load_default()


def detect_speckles(
    rgba: np.ndarray,
    dist_thresh: float = 42.0,
    max_cluster_px: int = 3,
    rare_max_count: int = 3,
    min_dom_neighbors: int = 3,
    min_dom_ratio: float = 0.70,
    min_confidence: float = 0.65,
    symmetry_protect: bool = True,
    outline_colors: Optional[Set[Tuple[int, int, int]]] = None,
    protected_colors: Optional[Set[Tuple[int, int, int]]] = None,
    ref_palette: Optional[Sequence[Tuple[int, int, int]]] = None,
) -> Dict:
    """
    Detect suspected h264 yuv420p compression speckles on an RGBA sprite array
    without modifying the input image.

    Criteria:
      1. Near-color neighborhood mismatch: pixel color C differs from its
         non-outline 8-neighborhood dominant color M with Euclidean RGB distance
         <= `dist_thresh`, small 4-connected same-color cluster (`<= max_cluster_px`),
         and C is not a whitelisted outline/iris/gold/hairpin role color.
      2. Rare edge bleed: C appears `<= rare_max_count` times globally AND touches
         a dark outline/edge (and is not a protected role color).
      3. Horizontal symmetry check: if the mirrored coordinate across the sprite
         bbox centerline has the exact same color C (intentional symmetric pixel),
         suppress when `symmetry_protect=True`; if the mirrored side has clean
         dominant color M instead of C, boost confidence (+0.25).

    Returns dict containing `count`, `params`, `items` (sorted by confidence desc),
    and `preview_rgba` (in-memory preview with suggested replacements applied).
    """
    arr = np.asarray(rgba, dtype=np.uint8)
    h, w = arr.shape[:2]
    alpha = arr[..., 3] >= 128

    outlines = outline_colors if outline_colors is not None else {_hex_to_rgb(x) for x in OUTLINE_HEX}
    protected = protected_colors if protected_colors is not None else {_hex_to_rgb(x) for x in PROTECTED_ROLE_HEX}
    iris_rgbs = {_hex_to_rgb(x) for x in IRIS_HEX}
    ref_set: Optional[Set[Tuple[int, int, int]]] = (
        {tuple(int(v) for v in col[:3]) for col in ref_palette} if ref_palette is not None else None
    )

    ys_a, xs_a = np.where(alpha)
    if len(ys_a) == 0:
        return {
            "size": [w, h],
            "count": 0,
            "items": [],
            "preview_rgba": arr.copy(),
        }

    bx0, bx1 = int(xs_a.min()), int(xs_a.max())
    sym_cx = (bx0 + bx1) / 2.0

    # Global color counts among opaque pixels
    opaque_rgbs = [tuple(int(v) for v in c) for c in arr[alpha][:, :3].tolist()]
    global_counts = Counter(opaque_rgbs)

    # Precompute 4-connected same-color component sizes
    cc_size = np.zeros((h, w), dtype=np.int32)
    vis = np.zeros((h, w), dtype=bool)
    for y in range(h):
        for x in range(w):
            if not alpha[y, x] or vis[y, x]:
                continue
            col = tuple(int(v) for v in arr[y, x, :3])
            comp = []
            q = deque([(x, y)])
            vis[y, x] = True
            while q:
                cx, cy = q.popleft()
                comp.append((cx, cy))
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < w and 0 <= ny < h and alpha[ny, nx] and not vis[ny, nx]:
                        if tuple(int(v) for v in arr[ny, nx, :3]) == col:
                            vis[ny, nx] = True
                            q.append((nx, ny))
            sz = len(comp)
            for cx, cy in comp:
                cc_size[cy, cx] = sz

    items: List[Dict] = []
    preview = arr.copy()

    for y in range(h):
        for x in range(w):
            if not alpha[y, x]:
                continue
            c = tuple(int(v) for v in arr[y, x, :3])
            # Never flag dark outlines or whitelisted iris/gold/hairpin role colors
            if c in outlines or c in protected or _luma(c) < 72.0:
                continue

            # Gather 8-neighbors & 4-neighbors
            n8_non_out: List[Tuple[int, int, int]] = []
            n4_non_out: List[Tuple[int, int, int]] = []
            touches_outline = False
            touches_dark_or_edge = False
            touches_iris_4 = False
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nx, ny = x + dx, y + dy
                    if not (0 <= nx < w and 0 <= ny < h) or not alpha[ny, nx]:
                        touches_dark_or_edge = True
                        continue
                    nc = tuple(int(v) for v in arr[ny, nx, :3])
                    if (dx == 0 or dy == 0) and nc in iris_rgbs:
                        touches_iris_4 = True
                    if nc in outlines or _luma(nc) < 85.0:
                        touches_outline = True
                        touches_dark_or_edge = True
                    else:
                        n8_non_out.append(nc)
                        if dx == 0 or dy == 0:
                            n4_non_out.append(nc)

            # Protect white sclera / eye specular highlight orthogonally adjacent to iris pixels
            if touches_iris_4 and min(c) >= 240:
                continue

            if not n8_non_out:
                continue

            # Dominant color in non-self, non-outline neighborhood (break ties using 4-neighbors)
            other8 = [nc for nc in n8_non_out if nc != c]
            if not other8:
                continue
            cnt8 = Counter(other8)
            cnt4 = Counter(nc for nc in n4_non_out if nc != c)
            other_counts = sorted(
                cnt8.items(),
                key=lambda kv: (-kv[1], -cnt4.get(kv[0], 0), _rgb_dist(c, kv[0])),
            )
            dom_col, dom_cnt = other_counts[0]
            dom_cnt4 = cnt4.get(dom_col, 0)
            other_ratio = dom_cnt / len(other8)
            dist = _rgb_dist(c, dom_col)
            csz = int(cc_size[y, x])
            gcnt = int(global_counts[c])

            # Check horizontal symmetry across sprite centerline (within +-1px x tolerance)
            mx_f = 2.0 * sym_cx - x
            mx_cands = {int(round(mx_f)) + off for off in (-1, 0, 1)}
            mirror_has_same = False
            mirror_has_dom = False
            for mx in mx_cands:
                if 0 <= mx < w and alpha[y, mx]:
                    mc = tuple(int(v) for v in arr[y, mx, :3])
                    if mc == c:
                        mirror_has_same = True
                    if mc == dom_col:
                        mirror_has_dom = True

            # Protect intentional horizontally symmetric details inside flat areas
            # (do not blindly suppress outline-hugging edge-bleed, which can occur on both sides of a symmetric outline)
            if symmetry_protect and mirror_has_same and not touches_outline and abs(x - sym_cx) >= 2.0:
                continue

            reasons: List[str] = []
            conf = 0.0

            # Criterion 1: small cluster differing from a PURE dominant surround by small RGB distance
            # Requiring other_ratio >= min_dom_ratio prevents flagging normal 2-band gradient transitions.
            pure_edge_bar = touches_outline and other_ratio >= 0.99 and dom_cnt4 >= 1
            near_match = (
                csz <= max_cluster_px
                and dist <= dist_thresh
                and other_ratio >= min_dom_ratio
                and dom_cnt >= min_dom_neighbors
                and (dom_cnt4 >= 2 or (dom_cnt >= 5 and dom_cnt4 >= 1) or pure_edge_bar)
            )
            if near_match:
                reasons.append(f"near_neighbor(d={dist:.1f},dom={dom_cnt}/{len(other8)})")
                # Closer color + stronger neighbor majority -> higher confidence
                closeness = max(0.0, 1.0 - dist / max(1.0, dist_thresh))
                dominance = min(1.0, dom_cnt / 5.0)
                conf = max(conf, 0.50 + 0.16 * closeness + 0.14 * dominance)

            # Criterion 2: rare global color (<= rare_max_count) hugging an outline
            rare_edge = (gcnt <= rare_max_count) and touches_outline and (csz <= max_cluster_px)
            if rare_edge:
                reasons.append(f"rare_edge(n={gcnt})")
                conf = max(conf, 0.68)
                if near_match:
                    conf += 0.12

            # Optional reference palette check: small off-palette chroma bleed inside pure surround
            not_in_ref = ref_set is not None and (c not in ref_set)
            if not_in_ref and csz <= max_cluster_px and dist <= dist_thresh * 1.4 and other_ratio >= 0.65 and dom_cnt >= 2:
                reasons.append("not_in_ref_palette")
                conf = max(conf, 0.65) + (0.12 if (near_match or rare_edge) else 0.0)

            if not reasons:
                continue

            if touches_outline:
                reasons.append("touches_outline")
                conf += 0.08
            if mirror_has_dom and not mirror_has_same:
                reasons.append("asymmetric")
                conf += 0.18

            conf = min(1.0, round(conf, 3))
            if conf < min_confidence:
                continue

            items.append({
                "x": int(x),
                "y": int(y),
                "orig_hex": rgb_to_hex(c),
                "suggested_hex": rgb_to_hex(dom_col),
                "dist_rgb": round(dist, 2),
                "cluster_px": csz,
                "global_count": gcnt,
                "reasons": reasons,
                "confidence": conf,
            })
            preview[y, x, :3] = dom_col
            preview[y, x, 3] = 255

    # Integrate white-material purity rule (eyewhite + socks/shoes/white clothes):
    # skin/pink contamination inside confirmed white regions is always high-confidence.
    wh_res = clean_whites(arr, white_rgb=DEFAULT_EYE_WHITE_RGB, preserve_eye_shadow=True)
    if wh_res["changes"]:
        by_coord = {(it["x"], it["y"]): it for it in items}
        for chg in wh_res["changes"]:
            ex, ey = chg["x"], chg["y"]
            reg = chg["region"]
            new_rgb = hex_to_rgb(chg["new_hex"])
            c = (int(arr[ey, ex, 0]), int(arr[ey, ex, 1]), int(arr[ey, ex, 2]))
            d_white = round(_rgb_dist(c, new_rgb), 2)
            tag = "eyewhite_bleed" if reg == "eyewhite" else f"white_fabric_bleed({reg})"
            min_c = 0.96 if reg == "eyewhite" else 0.92
            if (ex, ey) in by_coord:
                it = by_coord[(ex, ey)]
                if tag not in it["reasons"]:
                    it["reasons"].insert(0, tag)
                it["suggested_hex"] = chg["new_hex"]
                it["dist_rgb"] = d_white
                it["confidence"] = max(it["confidence"], min_c)
            else:
                it = {
                    "x": ex,
                    "y": ey,
                    "orig_hex": chg["orig_hex"],
                    "suggested_hex": chg["new_hex"],
                    "dist_rgb": d_white,
                    "cluster_px": int(cc_size[ey, ex]),
                    "global_count": int(global_counts[c]),
                    "reasons": [tag],
                    "confidence": min_c,
                }
                items.append(it)
                by_coord[(ex, ey)] = it
            preview[ey, ex, :3] = new_rgb
            preview[ey, ex, 3] = 255

    items.sort(key=lambda it: (-it["confidence"], it["y"], it["x"]))
    return {
        "size": [w, h],
        "count": len(items),
        "params": {
            "dist_thresh": dist_thresh,
            "max_cluster_px": max_cluster_px,
            "rare_max_count": rare_max_count,
            "min_dom_neighbors": min_dom_neighbors,
            "min_dom_ratio": min_dom_ratio,
            "min_confidence": min_confidence,
            "symmetry_protect": symmetry_protect,
        },
        "items": items,
        "preview_rgba": preview,
    }


def render_speckle_review(
    orig_rgba: np.ndarray,
    report: Dict,
    out_path: Path,
    title: str = "",
    scale: int = 8,
) -> None:
    """
    Render an 8x 3-column speckle comparison PNG (does NOT touch the original sprite):
      Col 1: Original (8x)
      Col 2: Suspected speckles highlighted with red/orange pixel boxes (8x)
      Col 3: Preview after replacing speckles with suggested neighborhood mode (8x)
    """
    orig_im = Image.fromarray(orig_rgba)
    prev_im = Image.fromarray(report["preview_rgba"])
    w, h = orig_im.size
    cw, ch = w * scale, h * scale
    pad = 16
    hdr_h = 40
    lbl_h = 24

    total_w = 3 * cw + 4 * pad
    total_h = hdr_h + lbl_h + ch + pad * 2
    sheet = Image.new("RGBA", (total_w, total_h), (236, 239, 246, 255))
    draw = ImageDraw.Draw(sheet)
    f_hdr = _load_font(16)
    f_lbl = _load_font(13)

    draw.rectangle([0, 0, total_w, hdr_h], fill=(27, 20, 46, 255))
    hdr_txt = f"Speckle Check ({scale}x)  |  {title}  |  Suspected: {report['count']} px (read-only preview)"
    draw.text((pad, 10), hdr_txt, fill=(253, 250, 255, 255), font=f_hdr)

    bg_col = (248, 250, 254, 255)
    bdr_col = (176, 182, 204, 255)

    orig_up = orig_im.resize((cw, ch), Image.NEAREST)
    marked_up = orig_up.copy()
    md = ImageDraw.Draw(marked_up)
    for it in report["items"]:
        x0 = it["x"] * scale
        y0 = it["y"] * scale
        box_col = (235, 32, 56, 255) if it["confidence"] >= 0.75 else (245, 130, 24, 255)
        md.rectangle([x0 - 1, y0 - 1, x0 + scale, y0 + scale], outline=box_col, width=2)
    prev_up = prev_im.resize((cw, ch), Image.NEAREST)

    cols = [
        ("1. Original (unchanged)", orig_up),
        (f"2. Suspected Speckles ({report['count']} px)", marked_up),
        ("3. Suggested Replacement Preview", prev_up),
    ]
    cy = hdr_h + lbl_h
    for ci, (lbl, im) in enumerate(cols):
        x0 = pad + ci * (cw + pad)
        draw.text((x0 + 2, hdr_h + 4), lbl, fill=(28, 32, 48, 255), font=f_lbl)
        cell = Image.new("RGBA", (cw, ch), bg_col)
        cell.alpha_composite(im, (0, 0))
        sheet.alpha_composite(cell, (x0, cy))
        draw.rectangle([x0, cy, x0 + cw - 1, cy + ch - 1], outline=bdr_col, width=2)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(out_path)


def save_speckle_json(report: Dict, sprite_path: Path, json_path: Path) -> None:
    payload = {
        "sprite": str(sprite_path),
        "size": report["size"],
        "count": report["count"],
        "params": report["params"],
        "items": report["items"],
    }
    json_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
