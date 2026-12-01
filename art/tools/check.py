#!/usr/bin/env python3
"""Validate restored or drawn pixel-art sprites against agy-mascot quality constraints.

Checks (matching Global Constraints & Review Focus):
  - non_binary_alpha_px == 0  (alpha must be strictly 0 or 255)
  - orphan_px == 0            (opaque pixels with 0 opaque 4-connected neighbors)
  - color_count <= max_colors (default 48 unique RGB colors among opaque pixels)
  - Reports connected components, bounding box, and foot baseline row.

Usage:
    python art/tools/check.py art/source/big/idle-0.png art/source/big/idle-1.png
    python art/tools/check.py art/source/big/idle-0.png --max-colors 48 --json
"""

import argparse
import json
import sys
from collections import Counter, deque
from pathlib import Path
from typing import Dict, List, Tuple
from PIL import Image


def check_sprite(path: Path, max_colors: int = 48) -> Dict:
    img = Image.open(path).convert("RGBA")
    w, h = img.size
    px = img.load()

    non_binary_alpha_px = 0
    opaque_px = 0
    colors = Counter()
    opaque_coords = set()

    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a not in (0, 255):
                non_binary_alpha_px += 1
            if a == 255:
                opaque_px += 1
                colors[(r, g, b)] += 1
                opaque_coords.add((x, y))

    # Orphan pixels: opaque pixels with 0 opaque 4-neighbors
    orphan_4: List[Tuple[int, int]] = []
    orphan_8: List[Tuple[int, int]] = []
    for (x, y) in opaque_coords:
        n4 = sum(
            1 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1))
            if (x + dx, y + dy) in opaque_coords
        )
        if n4 == 0:
            orphan_4.append((x, y))
            n8 = sum(
                1 for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                if (dx or dy) and (x + dx, y + dy) in opaque_coords
            )
            if n8 == 0:
                orphan_8.append((x, y))

    # 8-connected components among opaque pixels
    visited = set()
    components = []
    for start in opaque_coords:
        if start in visited:
            continue
        q = deque([start])
        visited.add(start)
        size = 0
        while q:
            cx, cy = q.popleft()
            size += 1
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nb = (cx + dx, cy + dy)
                    if nb in opaque_coords and nb not in visited:
                        visited.add(nb)
                        q.append(nb)
        components.append(size)
    components.sort(reverse=True)

    # Bounding box and foot baseline
    if opaque_coords:
        xs = [p[0] for p in opaque_coords]
        ys = [p[1] for p in opaque_coords]
        bbox = [min(xs), min(ys), max(xs) + 1, max(ys) + 1]
        baseline = max(ys)
    else:
        bbox = [0, 0, 0, 0]
        baseline = -1

    color_count = len(colors)
    passed = (
        non_binary_alpha_px == 0
        and len(orphan_4) == 0
        and color_count <= max_colors
        and opaque_px > 0
    )

    return {
        "file": str(path),
        "size": [w, h],
        "opaque_px": opaque_px,
        "bbox": bbox,
        "bbox_size": [bbox[2] - bbox[0], bbox[3] - bbox[1]],
        "baseline": baseline,
        "non_binary_alpha_px": non_binary_alpha_px,
        "orphan_px": len(orphan_4),
        "orphan_8_px": len(orphan_8),
        "orphan_coords": orphan_4[:10],
        "components_8": components,
        "color_count": color_count,
        "max_colors": max_colors,
        "pass": passed,
    }


def main():
    parser = argparse.ArgumentParser(description="Check pixel-art sprite quality rules.")
    parser.add_argument("images", nargs="+", type=Path)
    parser.add_argument("--max-colors", type=int, default=48)
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args()

    results = [check_sprite(p, max_colors=args.max_colors) for p in args.images]
    all_ok = all(r["pass"] for r in results)

    if args.as_json:
        print(json.dumps(results, indent=2))
    else:
        for r in results:
            status = "PASS" if r["pass"] else "FAIL"
            print(
                f"[{status}] {r['file']} "
                f"size={r['size'][0]}x{r['size'][1]} "
                f"bbox={r['bbox_size'][0]}x{r['bbox_size'][1]} "
                f"baseline={r['baseline']} "
                f"non_binary_alpha_px={r['non_binary_alpha_px']} "
                f"orphan_px={r['orphan_px']} "
                f"colors={r['color_count']}/{r['max_colors']} "
                f"components={len(r['components_8'])}"
            )
            if r["orphan_coords"]:
                print(f"       orphans: {r['orphan_coords']}")

    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
