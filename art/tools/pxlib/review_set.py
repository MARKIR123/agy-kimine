"""Build an isolated clean-review dataset and manifest for the pixel editor.

Copies cleaned sprites as editable targets alongside read-only `.orig.png`
references, generates pixel-diff `.changed.png` and `.uncertain.png` overlay
layers, and writes a standalone `manifest.json` inside the output directory.
"""

import json
import re
import shutil
from datetime import datetime
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple

import numpy as np
from PIL import Image

CHANGED_RGBA = (0, 224, 255, 255)
UNCERTAIN_RGBA = (255, 145, 36, 255)

_SKIP_DIRS = {"_backup", "edit", "__pycache__"}
_SKIP_SUFFIXES = (
    ".orig.png",
    ".changed.png",
    ".uncertain.png",
    ".ref.png",
    ".diff.png",
    "-review.png",
)


def _should_skip_png(path: Path) -> bool:
    name_low = path.name.lower()
    if name_low.startswith("review-"):
        return True
    if any(name_low.endswith(sfx) for sfx in _SKIP_SUFFIXES):
        return True
    for part in path.parts:
        if part in _SKIP_DIRS:
            return True
    return False


def _collect_pngs(paths: Sequence[Path]) -> List[Tuple[Path, Path]]:
    """Return `(base_dir, abs_png_path)` pairs for all non-auxiliary PNGs."""
    found: List[Tuple[Path, Path]] = []
    seen: Set[Path] = set()
    for raw in paths:
        p = Path(raw).resolve()
        if not p.exists():
            raise FileNotFoundError(f"Path does not exist: {raw}")
        if p.is_file():
            if p.suffix.lower() == ".png" and p not in seen:
                seen.add(p)
                found.append((p.parent, p))
        else:
            for item in sorted(p.rglob("*.png")):
                rel = item.relative_to(p)
                if _should_skip_png(rel):
                    continue
                resolved = item.resolve()
                if resolved not in seen:
                    seen.add(resolved)
                    found.append((p, resolved))
    return found


def _compute_baseline(rgba: np.ndarray) -> int:
    ys = np.where(rgba[..., 3] > 0)[0]
    return int(ys.max()) if len(ys) > 0 else -1


def _parse_anim_and_n(stem: str) -> Tuple[str, int]:
    m = re.match(r"^(.+)-(\d+)$", stem)
    if m:
        return m.group(1), int(m.group(2))
    return stem, 0


def _infer_who(clean_base: Path, clean_path: Path, orig_base: Path, orig_path: Path, who_override: Optional[str]) -> str:
    if who_override:
        return who_override
    clean_rel = clean_path.relative_to(clean_base)
    if len(clean_rel.parts) >= 2:
        return clean_rel.parts[-2]
    orig_rel = orig_path.relative_to(orig_base)
    if len(orig_rel.parts) >= 2:
        return orig_rel.parts[-2]
    if orig_base.name and orig_base.name not in ("source", "whites", "clean"):
        return orig_base.name
    return "review"


def _match_orig_for_clean(
    clean_base: Path,
    clean_path: Path,
    orig_entries: Sequence[Tuple[Path, Path]],
) -> Optional[Tuple[Path, Path]]:
    clean_rel_parts = clean_path.relative_to(clean_base).parts
    clean_rel_posix = "/".join(clean_rel_parts).lower()
    clean_name = clean_path.name.lower()

    # 1. Exact relative POSIX path match
    for obase, opath in orig_entries:
        orel = opath.relative_to(obase).as_posix().lower()
        if orel == clean_rel_posix:
            return (obase, opath)

    # 2. Trailing relative path segment match (e.g. eyes/happy_1.png vs parts/eyes/happy_1.png)
    if len(clean_rel_parts) >= 2:
        suffix = "/" + clean_rel_posix
        matches = [
            (ob, op)
            for ob, op in orig_entries
            if ("/" + op.relative_to(ob).as_posix().lower()).endswith(suffix)
        ]
        if len(matches) == 1:
            return matches[0]

    # 3. Basename match
    base_matches = [(ob, op) for ob, op in orig_entries if op.name.lower() == clean_name]
    if len(base_matches) == 1:
        return base_matches[0]
    if len(base_matches) > 1 and len(clean_rel_parts) >= 2:
        parent_low = clean_rel_parts[-2].lower()
        narrowed = [
            (ob, op) for ob, op in base_matches if op.parent.name.lower() == parent_low
        ]
        if len(narrowed) == 1:
            return narrowed[0]

    # 4. Flattened prefix match like `eyes_happy_1.png` -> `eyes/happy_1.png`
    stem_low = clean_path.stem.lower()
    for ob, op in orig_entries:
        pref_u = f"{op.parent.name.lower()}_{op.stem.lower()}"
        pref_d = f"{op.parent.name.lower()}-{op.stem.lower()}"
        if stem_low in (pref_u, pref_d):
            return (ob, op)

    return None


def _extract_xy_list(items: object) -> List[Tuple[int, int]]:
    coords: List[Tuple[int, int]] = []
    if not isinstance(items, list):
        return coords
    for it in items:
        if isinstance(it, dict) and "x" in it and "y" in it:
            coords.append((int(it["x"]), int(it["y"])))
        elif isinstance(it, (list, tuple)) and len(it) >= 2:
            coords.append((int(it[0]), int(it[1])))
    return coords


def load_uncertain_map(uncertain_paths: Optional[Sequence[Path]]) -> Dict[str, List[Tuple[int, int]]]:
    """Load uncertain pixel coordinates from whites/speckle JSON file(s) or directories.

    Returns a lookup dict keyed by normalized identifiers (full stem, basename,
    `<parent>/<name>`, and `<parent>/<stem>`) so frames match regardless of whether
    the JSON came from `px.py speckle`, `clean_whites`, or a batch summary.
    """
    result: Dict[str, List[Tuple[int, int]]] = {}
    if not uncertain_paths:
        return result

    json_files: List[Path] = []
    for raw in uncertain_paths:
        p = Path(raw).resolve()
        if not p.exists():
            raise FileNotFoundError(f"Uncertain JSON path does not exist: {raw}")
        if p.is_dir():
            json_files.extend(sorted(p.rglob("*.json")))
        else:
            json_files.append(p)

    def add_keys(raw_key: str, coords: List[Tuple[int, int]]) -> None:
        if not coords:
            return
        norm = str(raw_key).replace("\\", "/").strip()
        p = Path(norm)
        stem = p.stem
        # Strip `-review` suffix from speckle report names like `idle-0-review.json`
        base_stem = stem[:-7] if stem.lower().endswith("-review") else stem
        candidates = {
            norm.lower(),
            p.name.lower(),
            stem.lower(),
            base_stem.lower(),
            f"{base_stem.lower()}.png",
        }
        if len(p.parts) >= 2:
            parent_low = p.parts[-2].lower()
            candidates.add(f"{parent_low}/{p.name.lower()}")
            candidates.add(f"{parent_low}/{base_stem.lower()}")
            candidates.add(f"{parent_low}/{base_stem.lower()}.png")
        for k in candidates:
            existing = result.setdefault(k, [])
            for pt in coords:
                if pt not in existing:
                    existing.append(pt)

    for jf in json_files:
        data = json.loads(jf.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            # Case A: Single-frame speckle/whites report (`items` or `uncertain`)
            if "uncertain" in data or "items" in data:
                coords = _extract_xy_list(data.get("uncertain")) + _extract_xy_list(data.get("items"))
                key = data.get("sprite") or data.get("file") or data.get("name") or jf.stem
                add_keys(str(key), coords)
                if data.get("sprite"):
                    add_keys(jf.stem, coords)
                continue

            # Case B: Batch container `{ "frames": [ { "sprite": ..., "uncertain": [...] } ] }`
            if isinstance(data.get("frames"), list):
                for entry in data["frames"]:
                    if not isinstance(entry, dict):
                        continue
                    coords = _extract_xy_list(entry.get("uncertain")) + _extract_xy_list(entry.get("items"))
                    key = entry.get("sprite") or entry.get("file") or entry.get("name") or ""
                    if key:
                        add_keys(str(key), coords)
                continue

            # Case C: Mapping `{ "big/idle-0.png": [... or {uncertain/items}] }`
            for k, v in data.items():
                if isinstance(v, list):
                    add_keys(k, _extract_xy_list(v))
                elif isinstance(v, dict):
                    coords = _extract_xy_list(v.get("uncertain")) + _extract_xy_list(v.get("items"))
                    add_keys(k, coords)
        elif isinstance(data, list):
            for entry in data:
                if not isinstance(entry, dict):
                    continue
                coords = _extract_xy_list(entry.get("uncertain")) + _extract_xy_list(entry.get("items"))
                key = entry.get("sprite") or entry.get("file") or entry.get("name") or ""
                if key:
                    add_keys(str(key), coords)

    return result


def _lookup_uncertain(
    uncertain_map: Dict[str, List[Tuple[int, int]]],
    who: str,
    name: str,
    clean_path: Path,
    orig_path: Path,
) -> List[Tuple[int, int]]:
    keys = [
        f"{who}/{name}.png".lower(),
        f"{who}/{name}".lower(),
        clean_path.name.lower(),
        clean_path.stem.lower(),
        orig_path.name.lower(),
        orig_path.stem.lower(),
    ]
    for k in keys:
        if k in uncertain_map:
            return uncertain_map[k]
    return []


def _format_backup_stamp() -> str:
    now = datetime.now()
    return now.strftime("%Y%m%d-%H%M%S-") + f"{now.microsecond // 1000:03d}"


def build_review_set(
    orig_paths: Sequence[Path],
    clean_paths: Sequence[Path],
    out_dir: Path,
    uncertain_paths: Optional[Sequence[Path]] = None,
    force: bool = False,
    who_override: Optional[str] = None,
    default_ms: int = 650,
) -> Dict:
    """Create an isolated clean-review directory with `.orig.png`, `.changed.png`,
    `.uncertain.png`, editable sprite copies, and a standalone `manifest.json`.
    """
    orig_entries = _collect_pngs(orig_paths)
    clean_entries = _collect_pngs(clean_paths)
    if not clean_entries:
        raise ValueError("No cleaned PNG sprites found in --clean")
    if not orig_entries:
        raise ValueError("No original PNG sprites found in --orig")

    uncertain_map = load_uncertain_map(uncertain_paths)
    out_abs = Path(out_dir).resolve()

    # Match cleaned sprites to original sprites and plan all output paths first
    planned = []
    unmatched: List[str] = []
    used_rel_sprites: Set[str] = set()

    for cbase, cpath in clean_entries:
        matched = _match_orig_for_clean(cbase, cpath, orig_entries)
        if matched is None:
            unmatched.append(str(cpath))
            continue
        obase, opath = matched
        who = _infer_who(cbase, cpath, obase, opath, who_override)
        name = cpath.stem
        rel_sprite = f"{who}/{name}.png"
        if rel_sprite in used_rel_sprites:
            # Disambiguate rare collisions
            idx = 2
            while f"{who}/{name}_{idx}.png" in used_rel_sprites:
                idx += 1
            name = f"{name}_{idx}"
            rel_sprite = f"{who}/{name}.png"
        used_rel_sprites.add(rel_sprite)

        planned.append(
            {
                "who": who,
                "name": name,
                "clean_path": cpath,
                "orig_path": opath,
                "sprite_rel": rel_sprite,
                "orig_rel": f"{who}/{name}.orig.png",
                "changed_rel": f"{who}/{name}.changed.png",
                "uncertain_rel": f"{who}/{name}.uncertain.png",
            }
        )

    if not planned:
        raise ValueError(
            "None of the cleaned sprites could be matched to an original sprite in --orig"
        )

    # Check for existing target files BEFORE writing anything
    target_rels: List[str] = ["manifest.json"]
    for item in planned:
        target_rels.extend(
            [item["sprite_rel"], item["orig_rel"], item["changed_rel"], item["uncertain_rel"]]
        )

    existing_targets = [rel for rel in target_rels if (out_abs / rel).exists()]
    if existing_targets and not force:
        sample = ", ".join(existing_targets[:5])
        more = f" (+{len(existing_targets) - 5} more)" if len(existing_targets) > 5 else ""
        raise FileExistsError(
            f"Refusing to overwrite existing file(s) in {out_abs}: {sample}{more}. Pass --force to backup and overwrite."
        )

    backup_dir: Optional[Path] = None
    if existing_targets and force:
        stamp = _format_backup_stamp()
        backup_dir = out_abs / "_backup" / stamp
        for rel in existing_targets:
            src_existing = out_abs / rel
            dst_backup = backup_dir / rel
            dst_backup.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_existing, dst_backup)

    # Generate all review files
    frames_manifest: List[Dict] = []
    idle_map: Dict[str, str] = {}
    total_changed = 0
    total_uncertain = 0

    for item in planned:
        orig_im = Image.open(item["orig_path"]).convert("RGBA")
        clean_im = Image.open(item["clean_path"]).convert("RGBA")
        if orig_im.size != clean_im.size:
            raise ValueError(
                f"Size mismatch between orig {item['orig_path']} ({orig_im.size}) "
                f"and clean {item['clean_path']} ({clean_im.size})"
            )

        w, h = clean_im.size
        orig_arr = np.array(orig_im, dtype=np.uint8)
        clean_arr = np.array(clean_im, dtype=np.uint8)

        # changed.png: pixels where orig and clean differ on any RGBA channel
        diff_mask = np.any(orig_arr != clean_arr, axis=-1)
        changed_arr = np.zeros((h, w, 4), dtype=np.uint8)
        changed_arr[diff_mask] = CHANGED_RGBA
        changed_count = int(diff_mask.sum())

        # uncertain.png: annotated coordinates from whites/speckle JSON
        unc_coords = _lookup_uncertain(
            uncertain_map, item["who"], item["name"], item["clean_path"], item["orig_path"]
        )
        uncertain_arr = np.zeros((h, w, 4), dtype=np.uint8)
        valid_unc = 0
        for ux, uy in unc_coords:
            if 0 <= ux < w and 0 <= uy < h:
                uncertain_arr[uy, ux] = UNCERTAIN_RGBA
                valid_unc += 1

        sprite_dst = out_abs / item["sprite_rel"]
        orig_dst = out_abs / item["orig_rel"]
        changed_dst = out_abs / item["changed_rel"]
        uncertain_dst = out_abs / item["uncertain_rel"]
        sprite_dst.parent.mkdir(parents=True, exist_ok=True)

        shutil.copy2(item["clean_path"], sprite_dst)
        shutil.copy2(item["orig_path"], orig_dst)
        Image.fromarray(changed_arr).save(changed_dst)
        Image.fromarray(uncertain_arr).save(uncertain_dst)

        anim, frame_n = _parse_anim_and_n(item["name"])
        baseline = _compute_baseline(clean_arr)
        total_changed += changed_count
        total_uncertain += valid_unc

        frames_manifest.append(
            {
                "who": item["who"],
                "anim": anim,
                "n": frame_n,
                "sprite": item["sprite_rel"],
                "ref": item["orig_rel"],
                "orig": item["orig_rel"],
                "diff": None,
                "changed": item["changed_rel"],
                "uncertain": item["uncertain_rel"],
                "changedCount": changed_count,
                "uncertainCount": valid_unc,
                "baseline": baseline,
                "ms": int(default_ms),
            }
        )

        if anim == "idle" and frame_n == 0 and item["who"] not in idle_map:
            idle_map[item["who"]] = item["sprite_rel"]

    frames_manifest.sort(key=lambda f: (f["who"], f["anim"], f["n"], f["sprite"]))

    manifest = {
        "mode": "clean-review",
        "frames": frames_manifest,
        "idle": idle_map,
    }
    manifest_path = out_abs / "manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    return {
        "out_dir": str(out_abs),
        "manifest": str(manifest_path),
        "frame_count": len(frames_manifest),
        "total_changed": total_changed,
        "total_uncertain": total_uncertain,
        "unmatched": unmatched,
        "backup_dir": str(backup_dir) if backup_dir else None,
        "frames": frames_manifest,
    }
