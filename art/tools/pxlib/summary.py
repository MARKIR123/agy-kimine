"""Unified CLI check & summary formatter for px.py subcommands."""

from pathlib import Path
from typing import Dict, Optional, Sequence, Tuple


def format_check_summary(
    out_path: Path,
    check_res: Dict,
    new_colors: Sequence[Tuple[int, int, int]] = (),
    warnings: Sequence[str] = (),
    extra_lines: Optional[Sequence[str]] = None,
) -> str:
    """Format a uniform multi-line summary block for every image-producing px.py subcommand."""
    status = "PASS" if check_res["pass"] else "FAIL"
    w, h = check_res["size"]
    bw, bh = check_res["bbox_size"]
    new_hex = ", ".join(f"#{r:02x}{g:02x}{b:02x}" for r, g, b in new_colors) if new_colors else "none"
    lines = [
        f"[{status}] {out_path}",
        f"  size={w}x{h}  bbox={bw}x{bh}  baseline={check_res['baseline']}",
        (
            f"  colors={check_res['color_count']}/{check_res['max_colors']}  "
            f"new_colors=[{new_hex}]  "
            f"non_binary_alpha={check_res['non_binary_alpha_px']}  "
            f"orphans={check_res['orphan_px']}  "
            f"components={len(check_res['components_8'])}"
        ),
    ]
    if extra_lines:
        for ln in extra_lines:
            lines.append(f"  {ln}")
    for wmsg in warnings:
        lines.append(f"  {wmsg}")
    return "\n".join(lines)
