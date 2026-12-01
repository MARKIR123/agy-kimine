"""Lazy read-only SAM3 hybrid segmentation backend (only imported when --sam is used)."""

import os
import sys
from pathlib import Path
from typing import Dict, Optional, Sequence, Tuple

import numpy as np
from PIL import Image

from .bg_clean import clean_native_sulk_mask

DEFAULT_SAM3_CKPT = r"G:\hz\coastline_extraction\codes\semantic-segmentation\SAM-Series\sam3\weights\sam3.pt"
DEFAULT_SAM3_REPO = r"G:\hz\coastline_extraction\codes\semantic-segmentation\SAM-Series\sam3"


def resolve_sam3_paths(
    ckpt: Optional[str] = None,
    repo: Optional[str] = None,
) -> Tuple[str, Optional[str]]:
    """Resolve SAM3 checkpoint & optional repo path from CLI args -> env vars -> defaults."""
    eff_ckpt = ckpt or os.environ.get("AGY_SAM3_CKPT") or DEFAULT_SAM3_CKPT
    eff_repo = repo or os.environ.get("AGY_SAM3_REPO") or (
        DEFAULT_SAM3_REPO if Path(DEFAULT_SAM3_REPO).exists() else None
    )
    return eff_ckpt, eff_repo


def run_sam3_video_extract(
    frame_path: Path,
    grid_roi: Tuple[int, int, int, int],
    prompt_box: Sequence[int],
    mode: str = "bright_bg",
    fixed_scale: Optional[float] = 4.0,
    coarse: Tuple[float, float] = (3.85, 4.15),
    cov_thresh: float = 0.50,
    conf_thresh: float = 0.30,
    prompt_text: Optional[str] = None,
    sam_ckpt: Optional[str] = None,
    sam_repo: Optional[str] = None,
    clean_sulk_pockets: bool = False,
    device: str = "cuda",
) -> Dict:
    """
    Run SAM3 hybrid segmentation on a single video frame (read-only SAM3 weights/repo).
    Returns dict with `native_rgba` (tightly cropped), `native_ds_rgb` (un-matted ref crop),
    `raw_video_crop`, `meta`, `ginfo`, and `clean_stats`.
    """
    eff_ckpt, eff_repo = resolve_sam3_paths(sam_ckpt, sam_repo)
    if eff_repo and eff_repo not in sys.path:
        sys.path.insert(0, eff_repo)

    tools_dir = str(Path(__file__).resolve().parents[1])
    if tools_dir not in sys.path:
        sys.path.insert(0, tools_dir)

    import torch  # noqa: E402
    import sam_hybrid  # noqa: E402
    from sam3.model.sam3_image_processor import Sam3Processor  # noqa: E402
    from sam3.model_builder import build_sam3_image_model  # noqa: E402

    eff_device = device
    if eff_device == "cuda" and not torch.cuda.is_available():
        eff_device = "cpu"

    model = build_sam3_image_model(
        checkpoint_path=eff_ckpt,
        device=eff_device,
        load_from_HF=False,
    )
    processor = Sam3Processor(model, device=eff_device, confidence_threshold=conf_thresh)

    res = sam_hybrid.process_single_sam_frame(
        processor,
        frame_path,
        grid_roi=grid_roi,
        prompt_box=prompt_box,
        mode=mode,
        coarse=coarse,
        fixed_scale=fixed_scale,
        cov_thresh=cov_thresh,
        prompt_text=prompt_text,
        device=eff_device,
    )

    fg_mask = res["final_mask"]
    clean_stats: Dict[str, int] = {}
    if clean_sulk_pockets:
        fg_mask, clean_stats = clean_native_sulk_mask(res["ds_rgb"], fg_mask)

    ys, xs = np.where(fg_mask)
    if len(ys) == 0:
        raise RuntimeError(f"SAM3 hybrid produced empty mask on {frame_path}")
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1

    ds_arr = np.array(res["ds_rgb"].convert("RGB"), dtype=np.uint8)
    rgba_full = np.zeros((ds_arr.shape[0], ds_arr.shape[1], 4), dtype=np.uint8)
    rgba_full[fg_mask, :3] = ds_arr[fg_mask]
    rgba_full[fg_mask, 3] = 255

    native_rgba = Image.fromarray(rgba_full[y0:y1, x0:x1])
    native_ds_rgb = res["ds_rgb"].crop((x0, y0, x1, y1))

    g = res["ginfo"]
    vx0 = max(0, int(round(g["ox"] + (res["k0x"] + x0) * g["sx"])))
    vy0 = max(0, int(round(g["oy"] + (res["k0y"] + y0) * g["sy"])))
    vx1 = min(res["pil_img"].width, int(round(g["ox"] + (res["k0x"] + x1) * g["sx"])))
    vy1 = min(res["pil_img"].height, int(round(g["oy"] + (res["k0y"] + y1) * g["sy"])))
    raw_video_crop = res["pil_img"].crop((vx0, vy0, vx1, vy1))

    return {
        "native_rgba": native_rgba,
        "native_ds_rgb": native_ds_rgb,
        "raw_video_crop": raw_video_crop,
        "meta": res["meta"],
        "ginfo": g,
        "clean_stats": clean_stats,
        "sam_ckpt": eff_ckpt,
        "device": eff_device,
    }
