#!/usr/bin/env python3
"""
Layered Pixel Puppet Preview & Verification Tool (puppet_preview.py)

Implements the exact runtime rendering and timeline evaluation contract defined by
`art/puppet/rig.json` and `art/puppet/anims.json`, generating:
  1. `art/source/puppet/review-base.png`   - 4x comparison of orig idle | earless/tailless base | diff | reconstructed
  2. `art/source/puppet/review-parts.png`  - 8x labeled catalog of every part in rig.json
  3. `art/source/puppet/review-anims.png`  - 4x keyframe contact sheet across animations
  4. `art/source/puppet/anim/<anim>@4x.gif`- 4x animated GIF for every animation in anims.json

Usage:
    python art/tools/puppet_preview.py
    python art/tools/puppet_preview.py --fps 20 --scale 4
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_RIG = REPO_ROOT / "art" / "puppet" / "rig.json"
DEFAULT_ANIMS = REPO_ROOT / "art" / "puppet" / "anims.json"
DEFAULT_SRC = REPO_ROOT / "art" / "source" / "puppet"
READONLY_BIG = Path("G:/hz/codes/agy-mascot/art/source/big")

sys.path.insert(0, str(REPO_ROOT / "art" / "tools"))
import check as sprite_check  # noqa: E402


class PuppetCompositor:
    """Exact Python reference compositor matching PuppetPlayer runtime semantics."""

    def __init__(self, rig_path: Path, anims_path: Path, src_dir: Path):
        self.rig = json.loads(rig_path.read_text(encoding="utf-8"))
        self.anims = json.loads(anims_path.read_text(encoding="utf-8"))
        self.src_dir = src_dir
        self.w = int(self.rig["canvas"]["w"])
        self.h = int(self.rig["canvas"]["h"])
        self.layers: List[str] = list(self.rig["layers"])
        self.head_slots = set(self.rig["headSlots"])
        self.defaults: Dict[str, Optional[str]] = dict(self.rig["defaults"])

        # Preload base sprites
        self.base_imgs: Dict[str, Image.Image] = {}
        for base_spec in self.rig["base"].values():
            for fname in base_spec["frames"]:
                p = self.src_dir / "base" / f"{fname}.png"
                self.base_imgs[fname] = Image.open(p).convert("RGBA")

        # Preload part sprites
        self.part_imgs: Dict[str, Image.Image] = {}
        for key in self.rig["parts"].keys():
            slot, name = key.split("/", 1)
            p = self.src_dir / "parts" / slot / f"{name}.png"
            if p.exists():
                self.part_imgs[key] = Image.open(p).convert("RGBA")

    def eval_state(self, anim_name: str, t_ms: int) -> Dict:
        """Evaluate active slot values, offsets, and shake at timestamp `t_ms`."""
        anim = self.anims[anim_name]
        dur = int(anim["durationMs"])
        if anim.get("loop", False) and dur > 0:
            t_eval = t_ms % dur
        else:
            t_eval = min(t_ms, max(0, dur - 1))

        state: Dict[str, object] = dict(self.defaults)
        state["dx"] = 0
        state["dy"] = 0
        state["shake"] = None
        shake_start_t = 0

        for key in anim["keys"]:
            kt = int(key["t"])
            if kt > t_eval:
                break
            for slot in ("eyes", "mouth", "blush", "ears", "tail", "fx"):
                if slot in key:
                    state[slot] = key[slot]
            if "dx" in key:
                state["dx"] = int(key["dx"])
            if "dy" in key:
                state["dy"] = int(key["dy"])
            if "shake" in key:
                if key["shake"] != state["shake"]:
                    shake_start_t = kt
                state["shake"] = key["shake"]

        sx, sy = 0, 0
        shake = state["shake"]
        if isinstance(shake, dict):
            period = max(2, int(shake.get("periodMs", 100)))
            amp = int(shake.get("amp", 1))
            half = max(1.0, period / 2.0)
            phase = int((t_eval - shake_start_t) // half)
            delta = amp if (phase % 2 == 0) else -amp
            if shake.get("axis", "x") == "x":
                sx = delta
            else:
                sy = delta

        # Base breathing frame & headOffset (evaluated on continuous elapsed t_ms)
        base_spec = self.rig["base"][anim["base"]]
        frames = base_spec["frames"]
        b_ms = max(1, int(base_spec["ms"]))
        b_idx = (t_ms // b_ms) % len(frames)
        head_off = base_spec["headOffset"][b_idx]

        state["base_frame"] = frames[b_idx]
        state["head_ox"] = int(head_off[0])
        state["head_oy"] = int(head_off[1])
        state["off_x"] = int(state["dx"]) + sx
        state["off_y"] = int(state["dy"]) + sy
        return state

    def render_frame(self, anim_name: str, t_ms: int, pad: int = 4) -> Image.Image:
        """Render a single native-pixel RGBA frame with `pad`px safety margin for dx/dy/shake."""
        st = self.eval_state(anim_name, t_ms)
        canvas = Image.new("RGBA", (self.w + pad * 2, self.h + pad * 2), (0, 0, 0, 0))
        ox = int(st["off_x"]) + pad
        oy = int(st["off_y"]) + pad
        hox = int(st["head_ox"])
        hoy = int(st["head_oy"])

        for layer in self.layers:
            if layer == "base":
                im = self.base_imgs[str(st["base_frame"])]
                canvas.alpha_composite(im, (ox, oy))
            else:
                val = st.get(layer)
                if not val:
                    continue
                key = f"{layer}/{val}"
                part_im = self.part_imgs.get(key)
                part_meta = self.rig["parts"].get(key)
                if part_im is None or part_meta is None:
                    # Gracefully skip procedural/missing layers (e.g., fx)
                    continue
                ax, ay = part_meta["anchor"]
                px = int(ax) + ox + (hox if layer in self.head_slots else 0)
                py = int(ay) + oy + (hoy if layer in self.head_slots else 0)
                canvas.alpha_composite(part_im, (px, py))
        return canvas


def make_checker(w: int, h: int, cell: int = 8) -> Image.Image:
    yy, xx = np.indices((h, w))
    c = ((xx // cell) + (yy // cell)) % 2
    arr = np.where(c[..., None] == 0, np.array([244, 246, 250, 255], np.uint8), np.array([228, 232, 240, 255], np.uint8))
    return Image.fromarray(arr, "RGBA")


def build_review_base(comp: PuppetCompositor, out_path: Path) -> None:
    """Render 4x `orig | base | diff (changed px red) | reconstructed (tail+base+ears)` for idle-0 & idle-1."""
    scale = 4
    cw, ch = comp.w * scale, comp.h * scale
    pad = 12
    lbl_h = 22
    hdr_h = 34
    cols = 4
    rows = 2
    sheet = Image.new("RGBA", (cols * (cw + pad) + pad, hdr_h + rows * (ch + lbl_h + pad) + pad), (235, 238, 246, 255))
    draw = ImageDraw.Draw(sheet)
    draw.text((pad, 10), "Puppet Base Verification (4x)  |  Orig Idle  |  Base (Earless+Tailless)  |  Diff (Red=Edited)  |  Reconstructed (tail/rest + base + ears/up)", fill=(24, 28, 44, 255))

    tail_im = comp.part_imgs["tail/rest"]
    tail_anc = comp.rig["parts"]["tail/rest"]["anchor"]
    ears_im = comp.part_imgs["ears/up"]
    ears_anc = comp.rig["parts"]["ears/up"]["anchor"]

    for ri, (fname, hdy) in enumerate([("idle-0", 0), ("idle-1", 1)]):
        orig = Image.open(READONLY_BIG / f"{fname}.png").convert("RGBA")
        base = comp.base_imgs[fname]
        orig_a = np.array(orig)
        base_a = np.array(base)
        diff_mask = np.any(orig_a != base_a, axis=-1)
        diff_vis = base_a.copy()
        diff_vis[diff_mask] = (235, 45, 75, 255)
        diff_im = Image.fromarray(diff_vis, "RGBA")

        recon = Image.new("RGBA", (comp.w, comp.h), (0, 0, 0, 0))
        recon.alpha_composite(tail_im, (tail_anc[0], tail_anc[1]))
        recon.alpha_composite(base, (0, 0))
        recon.alpha_composite(ears_im, (ears_anc[0], ears_anc[1] + hdy))
        rdiff = int(np.any(np.array(recon) != orig_a, axis=-1).sum())

        items = [
            (f"orig {fname}", orig),
            (f"base {fname}", base),
            (f"diff ({int(diff_mask.sum())} px)", diff_im),
            (f"recon (diff={rdiff} px)", recon),
        ]
        y0 = hdr_h + ri * (ch + lbl_h + pad)
        for ci, (lbl, im) in enumerate(items):
            x0 = pad + ci * (cw + pad)
            draw.text((x0 + 2, y0 + 2), lbl, fill=(24, 28, 44, 255))
            bg = make_checker(cw, ch, cell=8)
            up = im.resize((cw, ch), Image.NEAREST)
            bg.alpha_composite(up, (0, 0))
            sheet.alpha_composite(bg, (x0, y0 + lbl_h))
            draw.rectangle([x0, y0 + lbl_h, x0 + cw - 1, y0 + lbl_h + ch - 1], outline=(170, 178, 198, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def build_review_parts(comp: PuppetCompositor, out_path: Path, scale: int = 8) -> None:
    """Render 8x labeled grid of every part in rig.json."""
    keys = sorted(comp.rig["parts"].keys())
    max_w = max(comp.part_imgs[k].width for k in keys if k in comp.part_imgs)
    max_h = max(comp.part_imgs[k].height for k in keys if k in comp.part_imgs)
    cell_w = max(210, min(max_w * scale + 24, 460))
    cell_h = max(180, min(max_h * scale + 24, 290))
    cols = 5
    rows = (len(keys) + cols - 1) // cols
    pad = 12
    lbl_h = 30
    hdr_h = 34

    sheet = Image.new(
        "RGBA",
        (cols * (cell_w + pad) + pad, hdr_h + rows * (cell_h + lbl_h + pad) + pad),
        (235, 238, 246, 255),
    )
    draw = ImageDraw.Draw(sheet)
    draw.text((pad, 10), f"Puppet Parts Catalog (up to {scale}x nearest)  |  Total: {len(keys)} parts", fill=(24, 28, 44, 255))

    for idx, key in enumerate(keys):
        r, c = divmod(idx, cols)
        x0 = pad + c * (cell_w + pad)
        y0 = hdr_h + r * (cell_h + lbl_h + pad)
        im = comp.part_imgs[key]
        anc = comp.rig["parts"][key]["anchor"]
        slot, name = key.split("/", 1)
        res = sprite_check.check_sprite(comp.src_dir / "parts" / slot / f"{name}.png", max_colors=48)
        st = "OK" if res["pass"] else "FAIL"

        # Choose largest integer scale <= `scale` that fits inside cell cleanly
        fit_sc = min(scale, max(1, (cell_w - 16) // max(1, im.width)), max(1, (cell_h - 16) // max(1, im.height)))
        draw.text((x0 + 2, y0), f"{key}  ({fit_sc}x) [{st}]", fill=(24, 28, 44, 255))
        draw.text((x0 + 2, y0 + 14), f"{im.width}x{im.height} anc={anc} col={res['color_count']}", fill=(70, 78, 102, 255))

        bg = make_checker(cell_w, cell_h, cell=8)
        up = im.resize((im.width * fit_sc, im.height * fit_sc), Image.NEAREST)
        ox = (cell_w - up.width) // 2
        oy = (cell_h - up.height) // 2
        bg.alpha_composite(up, (ox, oy))
        sheet.alpha_composite(bg, (x0, y0 + lbl_h))
        draw.rectangle([x0, y0 + lbl_h, x0 + cell_w - 1, y0 + lbl_h + cell_h - 1], outline=(170, 178, 198, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def build_review_anims(comp: PuppetCompositor, out_path: Path, scale: int = 3) -> None:
    """Render keyframe contact sheet of all distinct animations (up to 4 keyframes per row)."""
    anim_names = [a for a in comp.anims.keys() if a not in ("pet_enjoy", "hiss")]
    fw = (comp.w + 8) * scale
    fh = (comp.h + 8) * scale
    max_keys = max(len(comp.anims[a]["keys"]) for a in anim_names)
    pad = 10
    lbl_w = 136
    hdr_h = 30
    row_h = fh + 22

    sheet = Image.new(
        "RGBA",
        (lbl_w + max_keys * (fw + pad) + pad, hdr_h + len(anim_names) * (row_h + pad) + pad),
        (235, 238, 246, 255),
    )
    draw = ImageDraw.Draw(sheet)
    draw.text((pad, 8), f"Puppet Animations Keyframe Contact Sheet ({scale}x)  |  {len(anim_names)} distinct timelines", fill=(24, 28, 44, 255))

    for ri, aname in enumerate(anim_names):
        anim = comp.anims[aname]
        y0 = hdr_h + ri * (row_h + pad)
        draw.text((pad, y0 + 24), aname, fill=(24, 28, 44, 255))
        draw.text((pad, y0 + 40), f"dur={anim['durationMs']}ms", fill=(70, 78, 102, 255))
        draw.text((pad, y0 + 54), f"loop={anim['loop']}", fill=(70, 78, 102, 255))
        for ki, key in enumerate(anim["keys"]):
            x0 = lbl_w + ki * (fw + pad)
            t = int(key["t"])
            fr = comp.render_frame(aname, t, pad=4)
            up = fr.resize((fw, fh), Image.NEAREST)
            bg = Image.new("RGBA", (fw, fh), (248, 250, 254, 255))
            bg.alpha_composite(up, (0, 0))
            draw.text((x0 + 2, y0), f"t={t}ms", fill=(40, 48, 72, 255))
            sheet.alpha_composite(bg, (x0, y0 + 16))
            draw.rectangle([x0, y0 + 16, x0 + fw - 1, y0 + 16 + fh - 1], outline=(185, 192, 210, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def export_anim_gifs(comp: PuppetCompositor, anim_dir: Path, scale: int = 4, step_ms: int = 50) -> List[Path]:
    """Export one 4x animated GIF per animation in anims.json."""
    anim_dir.mkdir(parents=True, exist_ok=True)
    paths: List[Path] = []
    bg_col = (242, 245, 252, 255)

    for aname, anim in comp.anims.items():
        dur = int(anim["durationMs"])
        # For non-looping animations, hold final frame briefly so viewers see the ending pose clearly
        total_ms = dur if anim.get("loop", False) else dur + 300
        # For looping anims, align total_ms cleanly to durationMs (or 2x if short, to show idle breathing)
        if anim.get("loop", False) and total_ms < 1300:
            total_ms = dur * 2

        frames: List[Image.Image] = []
        t = 0
        while t < total_ms:
            fr = comp.render_frame(aname, min(t, dur - 1) if not anim.get("loop", False) else t, pad=4)
            up = fr.resize((fr.width * scale, fr.height * scale), Image.NEAREST)
            flat = Image.new("RGBA", up.size, bg_col)
            flat.alpha_composite(up, (0, 0))
            frames.append(flat.convert("P", palette=Image.ADAPTIVE, colors=64))
            t += step_ms

        out_p = anim_dir / f"{aname}@{scale}x.gif"
        frames[0].save(
            out_p,
            save_all=True,
            append_images=frames[1:],
            duration=step_ms,
            loop=0,
            disposal=2,
            optimize=False,
        )
        paths.append(out_p)
    return paths


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Render puppet review sheets and 4x animated GIFs.")
    parser.add_argument("--rig", type=Path, default=DEFAULT_RIG)
    parser.add_argument("--anims", type=Path, default=DEFAULT_ANIMS)
    parser.add_argument("--src", type=Path, default=DEFAULT_SRC)
    parser.add_argument("--scale", type=int, default=4)
    parser.add_argument("--step-ms", type=int, default=50)
    args = parser.parse_args(argv)

    comp = PuppetCompositor(args.rig, args.anims, args.src)
    review_base = args.src / "review-base.png"
    review_parts = args.src / "review-parts.png"
    review_anims = args.src / "review-anims.png"
    anim_dir = args.src / "anim"

    build_review_base(comp, review_base)
    build_review_parts(comp, review_parts, scale=8)
    build_review_anims(comp, review_anims, scale=3)
    gifs = export_anim_gifs(comp, anim_dir, scale=args.scale, step_ms=args.step_ms)

    print(f"Saved: {review_base}")
    print(f"Saved: {review_parts}")
    print(f"Saved: {review_anims}")
    print(f"Exported {len(gifs)} GIFs to {anim_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
