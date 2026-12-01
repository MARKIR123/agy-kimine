"""Pixel editor handoff helper: writes aligned .ref.png / .diff.png and updates manifest.json."""

import json
import shutil
from pathlib import Path
from typing import Dict, Optional, Tuple

import numpy as np
from PIL import Image


def align_ref_to_canvas(
    ref_img: Image.Image,
    canvas_size: Tuple[int, int],
    bg_rgba: Tuple[int, int, int, int] = (27, 20, 46, 255),
) -> Image.Image:
    """
    Ensure reference layer matches exact sprite canvas `(w, h)` (opaque RGBA) so
    toggling `Q` in `art/tools/editor/` overlays 1:1 with zero shift.
    """
    cw, ch = canvas_size
    src = ref_img.convert("RGBA")
    if src.size == (cw, ch):
        out = Image.new("RGBA", (cw, ch), bg_rgba)
        out.alpha_composite(src, (0, 0))
        return out
    # Fit aspect-preserving centered on exact sprite canvas
    scale = min(cw / max(1, src.width), ch / max(1, src.height))
    nw = max(1, int(round(src.width * scale)))
    nh = max(1, int(round(src.height * scale)))
    resized = src.resize((nw, nh), Image.NEAREST)
    out = Image.new("RGBA", (cw, ch), bg_rgba)
    out.alpha_composite(resized, ((cw - nw) // 2, ch - nh))
    return out


def register_editor_frame(
    sprite_path: Path,
    ref_img: Image.Image,
    editor_root: Path,
    who: str = "big",
    anim: Optional[str] = None,
    frame_n: int = 0,
    baseline: int = 129,
    ms: int = 650,
    diff_img: Optional[Image.Image] = None,
) -> Dict[str, str]:
    """
    Write `<editor_root>/edit/<who>/<anim>-<n>.ref.png` and `.diff.png` and upsert
    the frame entry into `<editor_root>/edit/manifest.json` matching the exact
    `art/tools/editor/server.mjs` schema.

    If `sprite_path` lies inside `editor_root`, the manifest points directly to its
    relative POSIX path so edits save in place; otherwise a copy is staged under
    `<editor_root>/<who>/<anim>-<n>.png`.
    """
    root_abs = editor_root.resolve()
    sprite_abs = sprite_path.resolve()
    eff_anim = anim or sprite_path.stem

    try:
        rel_sprite = sprite_abs.relative_to(root_abs).as_posix()
    except ValueError:
        staged = root_abs / who / f"{eff_anim}-{frame_n}.png"
        staged.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(sprite_abs, staged)
        rel_sprite = staged.relative_to(root_abs).as_posix()

    sp_im = Image.open(sprite_abs).convert("RGBA")
    cw, ch = sp_im.size

    edit_dir = root_abs / "edit" / who
    edit_dir.mkdir(parents=True, exist_ok=True)
    ref_path = edit_dir / f"{eff_anim}-{frame_n}.ref.png"
    diff_path = edit_dir / f"{eff_anim}-{frame_n}.diff.png"

    ref_aligned = align_ref_to_canvas(ref_img, (cw, ch))
    ref_aligned.save(ref_path)

    if diff_img is not None:
        diff_out = diff_img.convert("RGBA")
        if diff_out.size != (cw, ch):
            diff_out = diff_out.resize((cw, ch), Image.NEAREST)
    else:
        diff_out = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    diff_out.save(diff_path)

    manifest_path = root_abs / "edit" / "manifest.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        manifest = {
            "frames": [],
            "idle": {
                "big": "big/idle-0.png",
                "mini": "mini/idle-0.png",
            },
        }

    frames = list(manifest.get("frames", []))
    entry = {
        "who": who,
        "anim": eff_anim,
        "n": int(frame_n),
        "sprite": rel_sprite,
        "ref": ref_path.relative_to(root_abs).as_posix(),
        "diff": diff_path.relative_to(root_abs).as_posix(),
        "baseline": int(baseline),
        "ms": int(ms),
    }

    replaced = False
    for idx, existing in enumerate(frames):
        if (
            existing.get("who") == who
            and existing.get("anim") == eff_anim
            and int(existing.get("n", -1)) == int(frame_n)
        ):
            frames[idx] = entry
            replaced = True
            break
    if not replaced:
        frames.append(entry)

    manifest["frames"] = frames
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    return {
        "manifest": str(manifest_path),
        "sprite": rel_sprite,
        "ref": str(ref_path),
        "diff": str(diff_path),
    }
