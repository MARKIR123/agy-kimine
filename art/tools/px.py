#!/usr/bin/env python3
"""
Unified Pixel-Art Pipeline CLI (art/tools/px.py)

Consolidates reference prep, Gemini concept pixelization, video frame / SAM3
hybrid restoration, puppet part cutting, animation preview rendering, and
pixel-editor handoff (`--editor`) into one consistent command.

Subcommands:
  prep-ref   <sprite.png>  Upscale native sprite onto flat bg for Gemini editing
  from-gen   <gen.png>     Grid-sample, remove white bg, lock palette, align & check
  from-video <frame.png>   Video ROI -> grid -> optional SAM3 -> palette lock & check
  cut-part   <src.png>     Cut puppet part (eyes/mouth/blush/ears/tail) & update rig.json
  preview    <anim|all>    Render puppet 4x GIF(s) (and review sheets when 'all')
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check as sprite_check  # noqa: E402
import cut_parts  # noqa: E402
import puppet_preview  # noqa: E402
from pxlib import (  # noqa: E402
    build_review_set,
    build_turnaround_sheets,
    clean_eye_whites,
    clean_orphans_and_align,
    clean_whites,
    detect_grid_params,
    detect_speckles,
    downsample_on_grid,
    format_check_summary,
    load_palette,
    parse_face_parts_spec,
    parse_regions,
    prep_reference_image,
    quantize_to_ref_palette,
    register_editor_frame,
    remove_white_background,
    render_eyewhite_review,
    render_speckle_review,
    render_whites_review,
    resolve_eye_white_rgb,
    run_from_clip,
    sample_uniform_grid,
    save_speckle_json,
    scale_sprite_checked,
)

DEFAULT_REF = Path("art/source/big/idle-0.png")
DEFAULT_RIG = REPO_ROOT / "art" / "puppet" / "rig.json"
DEFAULT_ANIMS = REPO_ROOT / "art" / "puppet" / "anims.json"
DEFAULT_PUPPET_SRC = REPO_ROOT / "art" / "source" / "puppet"
DEFAULT_EDITOR_ROOT = REPO_ROOT / "art" / "source"


def parse_canvas(text: str) -> Tuple[int, int]:
    parts = text.lower().split("x")
    if len(parts) != 2:
        raise argparse.ArgumentTypeError(f"--canvas must be WxH (e.g. 87x130); got {text!r}")
    w, h = int(parts[0]), int(parts[1])
    if w <= 0 or h <= 0:
        raise argparse.ArgumentTypeError(f"--canvas dimensions must be positive; got {text!r}")
    return w, h


def parse_box(text: str) -> Tuple[int, int, int, int]:
    parts = [int(v.strip()) for v in text.split(",")]
    if len(parts) != 4:
        raise argparse.ArgumentTypeError(f"Box/ROI must be x0,y0,x1,y1; got {text!r}")
    return parts[0], parts[1], parts[2], parts[3]


def add_editor_args(p: argparse.ArgumentParser) -> None:
    p.add_argument("--editor", action="store_true", help="Generate editor .ref/.diff layers and register in manifest.json")
    p.add_argument("--editor-root", type=Path, default=DEFAULT_EDITOR_ROOT, help="Editor source root (default: art/source)")
    p.add_argument("--who", default="big", help="Editor manifest group (default: big)")
    p.add_argument("--anim", default=None, help="Editor manifest anim name (default: output stem)")
    p.add_argument("--frame-n", type=int, default=0, help="Editor manifest frame index (default: 0)")
    p.add_argument("--ms", type=int, default=650, help="Editor manifest frame duration ms (default: 650)")


def cmd_prep_ref(args: argparse.Namespace) -> int:
    src = Image.open(args.sprite).convert("RGBA")
    out_im = prep_reference_image(
        src, scale=args.scale, bg=args.bg, pad_native=args.pad, frame_size=args.frame
    )
    out_path = args.out or args.sprite.with_name(f"{args.sprite.stem}_{args.scale}x_{args.bg}.png")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_im.save(out_path)

    chk = sprite_check.check_sprite(out_path, max_colors=48)
    frame_note = f", frame={args.frame[0]}x{args.frame[1]}" if args.frame else f", pad={args.pad}"
    extra = [f"prep-ref: input={src.width}x{src.height} -> {out_im.width}x{out_im.height} ({args.scale}x, bg={args.bg}{frame_note})"]
    if args.editor:
        reg = register_editor_frame(
            out_path, src, args.editor_root, who=args.who, anim=args.anim, frame_n=args.frame_n, baseline=chk["baseline"], ms=args.ms
        )
        extra.append(f"editor: manifest={reg['manifest']} ref={reg['ref']}")
    print(format_check_summary(out_path, chk, extra_lines=extra))
    return 0


def cmd_from_gen(args: argparse.Namespace) -> int:
    cw, ch = args.canvas
    baseline = args.baseline if args.baseline is not None else ch - 1
    ref_pal = load_palette(args.ref)
    gen_im = Image.open(args.generated).convert("RGB")

    ginfo = detect_grid_params(gen_im, min_scale=args.min_scale, max_scale=args.max_scale)
    native_rgb = downsample_on_grid(gen_im, ginfo, search_radius=args.snap_radius)
    rgba = remove_white_background(native_rgb)
    quant, new_cols = quantize_to_ref_palette(
        rgba, ref_pal, new_color_thresh=args.color_thresh, max_colors=args.max_colors
    )
    final_arr = clean_orphans_and_align(quant, target_h=ch, baseline_y=baseline, min_w=cw)

    out_path = args.out or args.generated.with_name(f"{args.generated.stem}_px.png")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(final_arr).save(out_path)

    chk = sprite_check.check_sprite(out_path, max_colors=args.max_colors)
    sp_rep = detect_speckles(final_arr)
    extra = [
        f"grid=({ginfo['sx']:.2f}x{ginfo['sy']:.2f}, contrast={ginfo['cx']:.2f}/{ginfo['cy']:.2f})  speckles={sp_rep['count']}",
    ]
    if args.editor:
        # Build aligned native reference image (un-matted downsampled grid aligned to sprite bbox)
        ys, xs = np.where(quant[..., 3] > 0)
        if len(ys) > 0:
            ref_crop = Image.fromarray(native_rgb[int(ys.min()) : int(ys.max()) + 1, int(xs.min()) : int(xs.max()) + 1])
        else:
            ref_crop = Image.fromarray(native_rgb)
        reg = register_editor_frame(
            out_path, ref_crop, args.editor_root, who=args.who, anim=args.anim, frame_n=args.frame_n, baseline=chk["baseline"], ms=args.ms
        )
        extra.append(f"editor: manifest={reg['manifest']} ref={reg['ref']}")

    print(format_check_summary(out_path, chk, new_colors=new_cols, extra_lines=extra))
    return 0 if chk["pass"] else 1


def cmd_from_video(args: argparse.Namespace) -> int:
    ref_pal = load_palette(args.ref)
    cw, ch = args.canvas if args.canvas is not None else (None, None)
    warnings: List[str] = []
    extra: List[str] = []

    if args.sam:
        from pxlib.sam_backend import run_sam3_video_extract

        prompt_box = list(args.box) if args.box is not None else list(args.roi)
        sam_res = run_sam3_video_extract(
            frame_path=args.frame,
            grid_roi=args.roi,
            prompt_box=prompt_box,
            mode=args.sam_mode,
            fixed_scale=args.scale,
            coarse=(args.scale - 0.15, args.scale + 0.15) if args.scale else (3.5, 5.5),
            cov_thresh=args.cov_thresh,
            conf_thresh=args.conf_thresh,
            prompt_text=args.sam_text,
            sam_ckpt=args.sam_ckpt,
            sam_repo=args.sam_repo,
            clean_sulk_pockets=args.sulk_clean,
            device=args.device,
        )
        raw_native_rgba = sam_res["native_rgba"]
        ref_for_editor = sam_res["native_ds_rgb"]
        m = sam_res["meta"]
        g = sam_res["ginfo"]
        extra.append(
            f"sam3: mode={m['mode']} score={m['score']} iou={m['box_iou']} "
            f"grid=({g['sx']:.3f}x{g['sy']:.3f}) native={raw_native_rgba.width}x{raw_native_rgba.height}"
        )
    else:
        frame_im = Image.open(args.frame).convert("RGB")
        if args.scale is not None:
            ginfo = detect_grid_params(
                frame_im, roi=args.roi, min_scale=max(1.0, args.scale - 0.15), max_scale=args.scale + 0.15, step=0.01
            )
            # Lock to requested scale if contrast is weak on small synthetic test frames
            if abs(ginfo["sx"] - args.scale) > 0.2:
                ginfo["sx"] = float(args.scale)
            if abs(ginfo["sy"] - args.scale) > 0.2:
                ginfo["sy"] = float(args.scale)
        else:
            ginfo = detect_grid_params(frame_im, roi=args.roi, min_scale=2.0, max_scale=12.0, step=0.05)

        native_rgb = sample_uniform_grid(frame_im, ginfo, roi=args.roi)
        rgba_arr = remove_white_background(native_rgb)
        ys, xs = np.where(rgba_arr[..., 3] > 0)
        if len(ys) > 0:
            x0, x1 = int(xs.min()), int(xs.max()) + 1
            y0, y1 = int(ys.min()), int(ys.max()) + 1
            raw_native_rgba = Image.fromarray(rgba_arr[y0:y1, x0:x1])
            ref_for_editor = Image.fromarray(native_rgb[y0:y1, x0:x1])
        else:
            raw_native_rgba = Image.fromarray(rgba_arr)
            ref_for_editor = Image.fromarray(native_rgb)
        extra.append(
            f"grid=({ginfo['sx']:.3f}x{ginfo['sy']:.3f}) native={raw_native_rgba.width}x{raw_native_rgba.height}"
        )

    # Lock to reference palette BEFORE any scaling
    quant_arr, new_cols = quantize_to_ref_palette(
        np.array(raw_native_rgba.convert("RGBA"), dtype=np.uint8),
        ref_pal,
        new_color_thresh=args.color_thresh,
        max_colors=args.max_colors,
    )
    quant_im = Image.fromarray(quant_arr)

    # Enforce integer-only scaling rule unless --resize-to is explicitly requested
    target_h_hint = (args.target_height if args.target_height is not None else None)
    scaled_im, scale_warn = scale_sprite_checked(
        quant_im,
        target_h=target_h_hint,
        resize_to=args.resize_to,
    )
    if scale_warn:
        warnings.append(scale_warn)

    scaled_arr = np.array(scaled_im.convert("RGBA"), dtype=np.uint8)
    eff_w = cw if cw is not None else scaled_im.width
    eff_h = ch if ch is not None else scaled_im.height
    eff_bl = args.baseline if args.baseline is not None else (eff_h - 1)
    final_arr = clean_orphans_and_align(scaled_arr, target_h=eff_h, baseline_y=eff_bl, min_w=eff_w)

    out_path = args.out or args.frame.with_name(f"{args.frame.stem}_px.png")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(final_arr).save(out_path)

    chk = sprite_check.check_sprite(out_path, max_colors=args.max_colors)
    sp_rep = detect_speckles(final_arr)
    extra.append(f"speckles={sp_rep['count']}")
    if args.editor:
        reg = register_editor_frame(
            out_path, ref_for_editor, args.editor_root, who=args.who, anim=args.anim, frame_n=args.frame_n, baseline=chk["baseline"], ms=args.ms
        )
        extra.append(f"editor: manifest={reg['manifest']} ref={reg['ref']}")

    print(format_check_summary(out_path, chk, new_colors=new_cols, warnings=warnings, extra_lines=extra))
    return 0 if chk["pass"] else 1


def cmd_cut_part(args: argparse.Namespace) -> int:
    base = np.array(Image.open(args.ref).convert("RGBA"), dtype=np.uint8)
    src = np.array(Image.open(args.src).convert("RGBA"), dtype=np.uint8)

    if args.no_align:
        aligned = cut_parts.shift_canvas(src, base.shape[0], base.shape[1], 0, 0)
        dx, dy = 0, 0
    else:
        aligned, dx, dy, _ = cut_parts.align_to_base(
            base, src, align_box=args.align_box, search_range=args.search_range
        )

    if args.slot in ("eyes", "mouth", "blush"):
        part, anchor = cut_parts.cut_face_slot(
            aligned, base, args.slot, window=args.window, keep_brows_over_hair=args.brows
        )
    else:
        if args.window is None:
            raise SystemExit(f"error: --window x0,y0,x1,y1 is required for slot {args.slot!r}")
        part, anchor = cut_parts.cut_bbox_slot(aligned, args.window)

    out_path = args.out or (DEFAULT_PUPPET_SRC / "parts" / args.slot / f"{args.name}.png")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(part).save(out_path)

    extra = [f"part={args.slot}/{args.name}  anchor=[{anchor[0]}, {anchor[1]}]  align_shift=[{dx}, {dy}]"]

    if args.rig is not None:
        rig_path: Path = args.rig
        if rig_path.exists():
            rig = json.loads(rig_path.read_text(encoding="utf-8"))
        else:
            rig = {
                "canvas": {"w": int(base.shape[1]), "h": int(base.shape[0])},
                "base": {"idle": {"frames": ["idle-0", "idle-1"], "ms": 650, "headOffset": [[0, 0], [0, 1]]}},
                "layers": ["tail", "base", "ears", "eyes", "mouth", "blush", "fx"],
                "headSlots": ["ears", "eyes", "mouth", "blush"],
                "parts": {},
                "defaults": {"eyes": None, "mouth": None, "blush": None, "ears": "up", "tail": "rest", "fx": None},
            }
        parts_dict = dict(rig.get("parts", {}))
        parts_dict[f"{args.slot}/{args.name}"] = {"anchor": [int(anchor[0]), int(anchor[1])]}
        rig["parts"] = dict(sorted(parts_dict.items()))
        rig_path.parent.mkdir(parents=True, exist_ok=True)
        rig_path.write_text(json.dumps(rig, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        extra.append(f"rig_updated={rig_path}")

    chk = sprite_check.check_sprite(out_path, max_colors=args.max_colors)
    if args.editor:
        # Reference crop from aligned source matching exact cut part bounds
        ax, ay = anchor
        ph, pw = part.shape[:2]
        ref_crop = Image.fromarray(aligned[ay : ay + ph, ax : ax + pw])
        reg = register_editor_frame(
            out_path,
            ref_crop,
            args.editor_root,
            who=args.who,
            anim=args.anim or f"{args.slot}_{args.name}",
            frame_n=args.frame_n,
            baseline=chk["baseline"],
            ms=args.ms,
        )
        extra.append(f"editor: manifest={reg['manifest']} ref={reg['ref']}")

    print(format_check_summary(out_path, chk, extra_lines=extra))
    return 0 if chk["pass"] else 1


def cmd_preview(args: argparse.Namespace) -> int:
    comp = puppet_preview.PuppetCompositor(args.rig, args.anims, args.src)
    anim_dir = args.src / "anim"

    if args.target == "all":
        puppet_preview.build_review_base(comp, args.src / "review-base.png")
        puppet_preview.build_review_parts(comp, args.src / "review-parts.png", scale=8)
        puppet_preview.build_review_anims(comp, args.src / "review-anims.png", scale=3)
        gifs = puppet_preview.export_anim_gifs(comp, anim_dir, scale=args.scale, step_ms=args.step_ms)
        print(f"Rendered review sheets + {len(gifs)} GIFs in {anim_dir}")
        return 0

    if args.target not in comp.anims:
        avail = ", ".join(sorted(comp.anims.keys()))
        raise SystemExit(f"Unknown animation {args.target!r}. Available: {avail}")

    # Export single requested animation GIF cleanly
    orig_anims = comp.anims
    comp.anims = {args.target: orig_anims[args.target]}
    gifs = puppet_preview.export_anim_gifs(comp, anim_dir, scale=args.scale, step_ms=args.step_ms)
    comp.anims = orig_anims
    print(f"Exported: {gifs[0]}")
    return 0


def cmd_model_sheet(args: argparse.Namespace) -> int:
    try:
        res = build_turnaround_sheets(
            front_path=args.front,
            back_path=args.back,
            out_dir=args.out_dir,
            side_path=args.side,
            side_label=args.side_label,
            gap_native=args.gap,
            scale=args.scale,
            max_align_diff=args.max_align_diff,
            strict_align=not args.allow_misalign,
        )
    except ValueError as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        return 1

    print(f"[PASS] Model sheet built in {args.out_dir} (views={' | '.join(res['views'])}, palette={res['palette_count']} colors)")
    for row in res["align_rows"]:
        st = "OK" if row["ok"] else "FAIL"
        print(f"  [{st}] {row['view']}.{row['landmark']}: y={row['view_y']} vs front y={row['ref_y']} (diff={row['diff']}px)")
    for k, v in res["outputs"].items():
        print(f"  {k}: {v}")
    return 0 if res["align_ok"] else 1


def _resolve_ref_palette(spec: Optional[str]) -> Optional[Path]:
    if not spec:
        return None
    if spec == "idle-0":
        return DEFAULT_REF if DEFAULT_REF.exists() else None
    p = Path(spec)
    if p.exists():
        return p
    cand = REPO_ROOT / "art" / "source" / "big" / f"{spec}.png"
    if cand.exists():
        return cand
    return p


def cmd_speckle(args: argparse.Namespace) -> int:
    rgba = np.array(Image.open(args.sprite).convert("RGBA"), dtype=np.uint8)
    # Optional reference palette check (does not alter original sprite)
    ref_note = ""
    ref_pal = None
    ref_path = _resolve_ref_palette(args.ref_palette)
    if ref_path is not None and ref_path.exists():
        ref_pal = load_palette(ref_path)
        ref_note = f" (ref_palette={len(ref_pal)} colors from {ref_path.name})"

    report = detect_speckles(
        rgba,
        dist_thresh=args.dist_thresh,
        max_cluster_px=args.max_cluster,
        rare_max_count=args.rare_count,
        min_dom_neighbors=args.min_dom,
        min_dom_ratio=args.min_dom_ratio,
        min_confidence=args.min_conf,
        symmetry_protect=not args.no_symmetry_protect,
        ref_palette=ref_pal,
    )

    out_png = args.out or (REPO_ROOT / "art" / "source" / "speckle" / f"{args.sprite.stem}-review.png")
    out_json = args.json_out or out_png.with_suffix(".json")
    render_speckle_review(rgba, report, out_png, title=args.sprite.name, scale=args.scale)
    save_speckle_json(report, args.sprite, out_json)

    print(f"[SPECKLE] {args.sprite}{ref_note}: {report['count']} suspected pixel(s)")
    print(f"  review_png: {out_png}")
    print(f"  report_json: {out_json}")
    for it in report["items"][:12]:
        print(
            f"  ({it['x']:2d},{it['y']:3d}) {it['orig_hex']} -> {it['suggested_hex']} "
            f"d={it['dist_rgb']:4.1f} conf={it['confidence']:.2f} [{', '.join(it['reasons'])}]"
        )
    if report["count"] > 12:
        print(f"  ... ({report['count'] - 12} more in {out_json})")
    return 0


def cmd_eyewhite(args: argparse.Namespace) -> int:
    src = args.sprite.resolve()
    out_path = (args.out or (REPO_ROOT / "art" / "source" / "eyewhite" / src.name)).resolve()
    if out_path == src:
        print(f"[ERROR] Refusing to overwrite input sprite in place: {src}", file=sys.stderr)
        return 2

    ref_path = _resolve_ref_palette(args.ref) if args.ref else (DEFAULT_REF if DEFAULT_REF.exists() else None)
    white_rgb = resolve_eye_white_rgb(ref_path=ref_path, white_hex=args.white_hex)

    rgba = np.array(Image.open(src).convert("RGBA"), dtype=np.uint8)
    res = clean_eye_whites(
        rgba,
        boxes=args.box,
        white_rgb=white_rgb,
        preserve_shadow=not args.no_preserve_shadow,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(res["cleaned_rgba"]).save(out_path)

    print(
        f"[EYEWHITE] {src.name} -> {out_path}  "
        f"(white={res['white_hex']}, eyes={res['eyes_found']}, "
        f"changed={res['changed_count']} px, shadow_kept={res['preserved_shadow_count']} px)"
    )
    for chg in res["changes"][:20]:
        print(f"  ({chg['x']:2d},{chg['y']:3d}) [{chg['side']:5s}] {chg['orig_hex']} -> {chg['new_hex']}")
    if res["changed_count"] > 20:
        print(f"  ... ({res['changed_count'] - 20} more changed pixels)")
    return 0


def cmd_whites(args: argparse.Namespace) -> int:
    src = args.sprite.resolve()
    out_path = (args.out or (REPO_ROOT / "art" / "source" / "whites" / src.name)).resolve()
    if out_path == src:
        print(f"[ERROR] Refusing to overwrite input sprite in place: {src}", file=sys.stderr)
        return 2

    regions = parse_regions(args.regions)
    ref_path = _resolve_ref_palette(args.ref) if args.ref else (DEFAULT_REF if DEFAULT_REF.exists() else None)
    white_rgb = resolve_eye_white_rgb(ref_path=ref_path, white_hex=args.white_hex)

    rgba = np.array(Image.open(src).convert("RGBA"), dtype=np.uint8)
    res = clean_whites(
        rgba,
        regions=regions,
        eye_boxes=args.box,
        white_rgb=white_rgb,
        preserve_eye_shadow=not args.no_preserve_shadow,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(res["cleaned_rgba"]).save(out_path)

    br = res["by_region"]
    print(
        f"[WHITES] {src.name} -> {out_path}  "
        f"(scale={'/'.join(res['white_scale_hex'])}, changed={res['changed_count']} px "
        f"[eye={br['eyewhite']}, socks={br['socks']}, shoes={br['shoes']}, clothes={br['clothes']}], "
        f"uncertain={res['uncertain_count']} px)"
    )
    for chg in res["changes"][:20]:
        print(f"  ({chg['x']:2d},{chg['y']:3d}) [{chg['region']:8s}] {chg['orig_hex']} -> {chg['new_hex']}")
    if res["changed_count"] > 20:
        print(f"  ... ({res['changed_count'] - 20} more changed pixels)")
    return 0


def cmd_review_set(args: argparse.Namespace) -> int:
    try:
        res = build_review_set(
            orig_paths=args.orig,
            clean_paths=args.clean,
            out_dir=args.out,
            uncertain_paths=args.uncertain,
            force=args.force,
            who_override=args.who,
            default_ms=args.ms,
        )
    except (FileExistsError, FileNotFoundError, ValueError) as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    backup_note = f"  backup={res['backup_dir']}" if res["backup_dir"] else ""
    print(
        f"[REVIEW-SET] {res['frame_count']} frame(s) -> {res['out_dir']}  "
        f"(changed={res['total_changed']} px, uncertain={res['total_uncertain']} px){backup_note}"
    )
    print(f"  manifest: {res['manifest']}")
    if res["unmatched"]:
        print(f"  unmatched clean files ({len(res['unmatched'])}): {', '.join(res['unmatched'][:5])}")
    return 0

def cmd_from_clip(args: argparse.Namespace) -> int:
    face_parts = parse_face_parts_spec(args.face_parts)
    out_dir = args.out_dir or (args.video.parent / f"{args.video.stem}_clip_out")
    eff_scale = None
    if args.scale is not None and str(args.scale).strip().lower() != "auto":
        eff_scale = float(args.scale)
    res = run_from_clip(
        video_path=args.video,
        ref_start_path=args.ref_start,
        out_dir=out_dir,
        ref_end_path=args.ref_end,
        scale=eff_scale,
        bg=args.bg,
        bg_tol=args.bg_tol,
        keys=args.keys,
        fps_override=args.fps,
        roi=args.roi,
        canvas=args.canvas,
        baseline=args.baseline,
        color_thresh=args.color_thresh,
        max_colors=args.max_colors,
        max_new_colors=args.max_new_colors,
        steady_thresh=args.steady_thresh,
        no_steady_lock=args.no_steady_lock,
        face_parts=face_parts,
        face_parts_frames=args.face_parts_frames,
        rig_path=args.rig,
        puppet_src=args.puppet_src,
        no_outline_complete=args.no_outline_complete,
        no_whites_clean=args.no_whites_clean,
        no_speckle_clean=args.no_speckle_clean,
        no_review_set=args.no_review_set,
        review_dir=args.review_dir,
        who=args.who,
        no_peak_shake=args.no_peak_shake,
        min_ms=args.min_ms,
        max_ms=args.max_ms,
        compare_scale=args.compare_scale,
    )
    ss = res["style_summary"]
    st = "PASS" if ss["all_check_pass"] else "FAIL"
    print(
        f"[FROM-CLIP {st}] {args.video.name} ({res['total_video_frames']}f @ {res['fps']}fps, "
        f"scale={res['scale']:.2f}x [{res['scale_mode']}]) -> "
        f"{len(res['keys'])} keys ({res['total_duration_ms']}ms total) in {out_dir}"
    )
    print(
        f"  style: max_new_colors={ss['max_new_colors']}  total_speckles={ss['total_speckles']}  "
        f"outline_breaks={ss['total_outline_breaks_before']}->{ss['total_outline_breaks_after']}  "
        f"max_height_dev={ss['max_height_diff_px']}px  max_baseline_dev={ss['max_baseline_diff_px']}px  "
        f"avg_steady_lock={ss['avg_steady_locked_pct']}%"
    )
    for k in res["keys"]:
        ks = k["style"]
        shake_s = " [PEAK+SHAKE]" if k.get("shake") else ""
        print(
            f"  {k['file']}: src=f{k['frame_idx']:04d}({k['t_ms']}ms)  ms={k['ms']}(raw {k['raw_ms']}){shake_s}  "
            f"drift=({k['drift_px'][0]:+.1f},{k['drift_px'][1]:+.1f})  steady={ks['steady_locked_pct']:.0f}%  "
            f"colors={ks['color_count']}(+{ks['new_colors_count']})  speckles={ks['speckles']}  "
            f"breaks={ks['outline_breaks_before']}->{ks['outline_breaks_after']}  h_dev={ks['height_diff_px']}px  "
            f"[{'PASS' if ks['check_pass'] else 'FAIL'}]"
        )
    for w in ss["warnings"]:
        print(f"  [WARN] {w}")
    print(f"  timing_json:     {res['outputs']['timing_json']}")
    print(f"  compare_png:     {res['outputs']['compare_png']}")
    print(f"  preview_gif:     {res['outputs']['preview_gif']}")
    if res["outputs"].get("review_manifest"):
        print(f"  review_manifest: {res['outputs']['review_manifest']}")
    return 0 if ss["all_check_pass"] else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="px.py",
        description="Unified pixel-art pipeline: prep-ref, from-gen, from-video, cut-part, preview.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # 1. prep-ref
    p_prep = sub.add_parser("prep-ref", help="Nearest-neighbor upscale sprite on flat bg for Gemini editing.")
    p_prep.add_argument("sprite", type=Path, help="Input native pixel-art PNG")
    p_prep.add_argument("--scale", type=int, default=8, help="Integer nearest-neighbor scale (default: 8)")
    p_prep.add_argument("--bg", default="white", help="Background color: white|black|transparent|#RRGGBB (default: white)")
    p_prep.add_argument("--pad", type=int, default=6, help="Native-pixel padding around sprite (default: 6)")
    p_prep.add_argument("--frame", type=parse_canvas, default=None, help="Optional fixed output frame WxH (e.g. 1080x1920 for 9:16 Veo)")
    p_prep.add_argument("--out", type=Path, default=None, help="Output PNG path")
    add_editor_args(p_prep)
    p_prep.set_defaults(func=cmd_prep_ref)

    # 2. from-gen
    p_gen = sub.add_parser("from-gen", help="Pixelize Gemini concept image -> clean native sprite.")
    p_gen.add_argument("generated", type=Path, help="Input generated concept image (PNG/JPG)")
    p_gen.add_argument("--ref", type=Path, default=DEFAULT_REF, help="Reference sprite for palette locking")
    p_gen.add_argument("--canvas", type=parse_canvas, default=(87, 130), help="Target canvas WxH (default: 87x130)")
    p_gen.add_argument("--baseline", type=int, default=129, help="Foot baseline row (default: 129)")
    p_gen.add_argument("--color-thresh", type=float, default=42.0, help="Euclidean RGB threshold for new colors (default: 42)")
    p_gen.add_argument("--max-colors", type=int, default=48, help="Max total palette colors (default: 48)")
    p_gen.add_argument("--min-scale", type=float, default=4.0, help="Min grid scale search bound (default: 4.0)")
    p_gen.add_argument("--max-scale", type=float, default=14.0, help="Max grid scale search bound (default: 14.0)")
    p_gen.add_argument("--snap-radius", type=float, default=1.6, help="Edge-lock drift snap radius in px (default: 1.6)")
    p_gen.add_argument("--out", type=Path, default=None, help="Output native sprite PNG")
    add_editor_args(p_gen)
    p_gen.set_defaults(func=cmd_from_gen)

    # 3. from-video
    p_vid = sub.add_parser("from-video", help="Restore sprite from video frame (optional --sam hybrid segmentation).")
    p_vid.add_argument("frame", type=Path, help="Input full-resolution video frame PNG")
    p_vid.add_argument("--roi", type=parse_box, required=True, help="Grid/crop ROI x0,y0,x1,y1")
    p_vid.add_argument("--scale", type=float, default=None, help="Known video pixel grid scale (e.g. 4)")
    p_vid.add_argument("--sam", action="store_true", help="Enable SAM3 hybrid segmentation backend")
    p_vid.add_argument("--box", type=parse_box, default=None, help="SAM3 prompt box x0,y0,x1,y1 (default: --roi)")
    p_vid.add_argument("--sam-mode", choices=("bright_bg", "dark_bg"), default="bright_bg")
    p_vid.add_argument("--sam-text", default=None, help="Optional SAM3 text prompt")
    p_vid.add_argument("--sam-ckpt", default=None, help="SAM3 weights path (or env AGY_SAM3_CKPT)")
    p_vid.add_argument("--sam-repo", default=None, help="Optional SAM3 repo path (or env AGY_SAM3_REPO)")
    p_vid.add_argument("--cov-thresh", type=float, default=0.50, help="SAM3 cell coverage threshold (default: 0.50)")
    p_vid.add_argument("--conf-thresh", type=float, default=0.30, help="SAM3 confidence threshold (default: 0.30)")
    p_vid.add_argument("--sulk-clean", action="store_true", help="Enable back-view shelf/leg-gap pocket cleaning")
    p_vid.add_argument("--device", choices=("cuda", "cpu"), default="cuda")
    p_vid.add_argument("--ref", type=Path, default=DEFAULT_REF, help="Reference sprite for palette locking")
    p_vid.add_argument("--canvas", type=parse_canvas, default=None, help="Optional target canvas WxH (e.g. 87x130)")
    p_vid.add_argument("--baseline", type=int, default=None, help="Foot baseline row (default: canvas_h - 1)")
    p_vid.add_argument("--target-height", type=int, default=None, help="Expected sprite height (warns if non-integer)")
    p_vid.add_argument("--resize-to", type=int, default=None, help="Explicit non-integer target sprite height (emits warning)")
    p_vid.add_argument("--color-thresh", type=float, default=42.0, help="Euclidean RGB threshold for new colors")
    p_vid.add_argument("--max-colors", type=int, default=48, help="Max total palette colors")
    p_vid.add_argument("--out", type=Path, default=None, help="Output native sprite PNG")
    add_editor_args(p_vid)
    p_vid.set_defaults(func=cmd_from_video)

    # 4. cut-part
    p_cut = sub.add_parser("cut-part", help="Cut puppet part aligned to idle-0 and write anchor to rig.json.")
    p_cut.add_argument("src", type=Path, help="Source sprite PNG")
    p_cut.add_argument("--slot", choices=("eyes", "mouth", "blush", "ears", "tail"), required=True)
    p_cut.add_argument("--name", required=True, help="Part name (e.g. happy_1, squeeze, back)")
    p_cut.add_argument("--ref", type=Path, default=DEFAULT_REF, help="Base idle-0.png path")
    p_cut.add_argument("--rig", type=Path, default=DEFAULT_RIG, help="rig.json to update (pass empty to skip)")
    p_cut.add_argument("--window", type=parse_box, default=None, help="Optional crop window x0,y0,x1,y1")
    p_cut.add_argument("--align-box", type=parse_box, default=cut_parts.DEFAULT_ALIGN_BOX)
    p_cut.add_argument("--search-range", type=int, default=4)
    p_cut.add_argument("--no-align", action="store_true")
    p_cut.add_argument("--brows", action="store_true", help="Keep dark eyebrows drawn over bangs (eyes slot)")
    p_cut.add_argument("--max-colors", type=int, default=48)
    p_cut.add_argument("--out", type=Path, default=None, help="Output PNG path")
    add_editor_args(p_cut)
    p_cut.set_defaults(func=cmd_cut_part)

    # 5. preview
    p_prev = sub.add_parser("preview", help="Render puppet preview GIF(s) from rig.json and anims.json.")
    p_prev.add_argument("target", help="Animation name (e.g. hiss@1) or 'all'")
    p_prev.add_argument("--rig", type=Path, default=DEFAULT_RIG)
    p_prev.add_argument("--anims", type=Path, default=DEFAULT_ANIMS)
    p_prev.add_argument("--src", type=Path, default=DEFAULT_PUPPET_SRC)
    p_prev.add_argument("--scale", type=int, default=4)
    p_prev.add_argument("--step-ms", type=int, default=50)
    p_prev.set_defaults(func=cmd_preview)

    # 6. model-sheet
    p_ms = sub.add_parser("model-sheet", help="Build turnaround-native.png, turnaround-8x.png, and turnaround-gen.png.")
    p_ms.add_argument("--front", type=Path, required=True, help="Front view native PNG (e.g. idle-0.png)")
    p_ms.add_argument("--side", type=Path, default=None, help="Optional right-facing side view native PNG (omitted -> placeholder)")
    p_ms.add_argument("--side-label", default=None, help="Optional header label for side slot (e.g. 'SIDE (TBD / temp)')")
    p_ms.add_argument("--back", type=Path, required=True, help="Back view native PNG (e.g. back.png)")
    p_ms.add_argument("--out-dir", type=Path, default=REPO_ROOT / "art" / "source" / "model-sheet")
    p_ms.add_argument("--gap", type=int, default=8, help="Native pixel gap between views (default: 8)")
    p_ms.add_argument("--scale", type=int, default=8, help="Scale for 8x sheets (default: 8)")
    p_ms.add_argument("--max-align-diff", type=int, default=1, help="Max allowed height-line diff in px (default: 1)")
    p_ms.add_argument("--allow-misalign", action="store_true", help="Warn instead of failing if height-line diff > max")
    p_ms.set_defaults(func=cmd_model_sheet)

    # 7. speckle
    p_sp = sub.add_parser(
        "speckle",
        help="Detect suspected h264 yuv420p compression speckles (read-only annotation & preview).",
        description=(
            "Detect suspected compression/chroma-bleed speckles without modifying the input sprite.\n"
            "Criteria:\n"
            "  1. Near-color neighbor mismatch: small cluster (<= --max-cluster) whose color differs from\n"
            "     non-outline neighborhood mode with RGB distance <= --dist-thresh (excludes outlines/iris/gold/hairpin).\n"
            "  2. Rare edge bleed: color appears <= --rare-count times globally and touches a dark outline.\n"
            "  3. Horizontal symmetry: mirrored same-color dots are protected unless --no-symmetry-protect;\n"
            "     one-sided asymmetric off-color dots receive a +0.18 confidence boost."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p_sp.add_argument("sprite", type=Path, help="Input sprite PNG (read-only, never overwritten)")
    p_sp.add_argument("--ref-palette", type=str, default=None, help="Optional reference sprite palette (e.g. idle-0 or path/to/idle-0.png)")
    p_sp.add_argument("--dist-thresh", type=float, default=42.0, help="Max Euclidean RGB distance to neighbor mode (default: 42.0)")
    p_sp.add_argument("--max-cluster", type=int, default=3, help="Max 4-connected same-color cluster size (default: 3)")
    p_sp.add_argument("--rare-count", type=int, default=3, help="Global pixel count threshold for rare edge bleed (default: 3)")
    p_sp.add_argument("--min-dom", type=int, default=3, help="Min non-outline 8-neighbors sharing dominant color (default: 3)")
    p_sp.add_argument("--min-dom-ratio", type=float, default=0.70, help="Min purity ratio of non-self, non-outline neighbors matching dominant color (default: 0.70; filters gradient borders)")
    p_sp.add_argument("--min-conf", type=float, default=0.65, help="Minimum confidence score [0..1] to report (default: 0.65)")
    p_sp.add_argument("--no-symmetry-protect", action="store_true", help="Do not suppress horizontally symmetric dots")
    p_sp.add_argument("--scale", type=int, default=8, help="Scale for 3-column review PNG (default: 8)")
    p_sp.add_argument("--out", type=Path, default=None, help="Output 8x comparison PNG path")
    p_sp.add_argument("--json-out", type=Path, default=None, help="Output JSON report path (default: alongside --out)")
    p_sp.set_defaults(func=cmd_speckle)

    # 8. eyewhite
    p_ew = sub.add_parser(
        "eyewhite",
        help="Clean compression-bleed pixels inside eye whites to pure white (writes new file, never overwrites).",
        description=(
            "Locate open heterochromia eye-white (sclera) regions and replace non-white bleed pixels\n"
            "(e.g. skin #feeae1 / pink #f7d2cc) with pure eye white (#fdfaff from idle-0 palette).\n"
            "Preserves irises, pupils, specular highlights, cyan tears, outlines, and neat 1px\n"
            "horizontally continuous upper-lash lavender shadow bands (unless --no-preserve-shadow)."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p_ew.add_argument("sprite", type=Path, help="Input sprite PNG (read-only, never overwritten)")
    p_ew.add_argument(
        "--box",
        type=parse_box,
        action="append",
        default=None,
        help="Optional eye ROI x0,y0,x1,y1 (pass once for both eyes or twice for left & right eye)",
    )
    p_ew.add_argument("--ref", type=str, default="idle-0", help="Reference sprite for eye-white hex (default: idle-0 -> #fdfaff)")
    p_ew.add_argument("--white-hex", type=str, default=None, help="Explicit target eye-white hex (overrides --ref)")
    p_ew.add_argument("--no-preserve-shadow", action="store_true", help="Also flatten continuous 1px upper-lash lavender shadow band")
    p_ew.add_argument("--out", type=Path, default=None, help="Output cleaned PNG path (must differ from input)")
    p_ew.set_defaults(func=cmd_eyewhite)

    # 9. whites
    p_wh = sub.add_parser(
        "whites",
        help="Clean skin/pink compression bleed across white materials (eyewhite, socks, shoes, white clothes).",
        description=(
            "Clean warm skin/pink bleed pixels (#feeae1, #f7d2cc, #fab4b7, etc.) inside confirmed white\n"
            "materials (eyewhite, socks, shoes, white clothes/lace/sleeves) by snapping to the closest tone\n"
            "in the white cloth scale (#fdfaff / #e8e0f6 / #ccc0e4). Existing lavender shadows are preserved;\n"
            "real skin (face, hands, thighs above dark sock cuffs) is strictly protected; uncertain regions\n"
            "are annotated only and never overwritten."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p_wh.add_argument("sprite", type=Path, help="Input sprite PNG (read-only, never overwritten)")
    p_wh.add_argument(
        "--regions",
        type=str,
        default="all",
        help="Comma-separated regions: all or subset of eyewhite,socks,shoes,clothes (default: all)",
    )
    p_wh.add_argument(
        "--box",
        type=parse_box,
        action="append",
        default=None,
        help="Optional eye ROI x0,y0,x1,y1 for eyewhite region",
    )
    p_wh.add_argument("--ref", type=str, default="idle-0", help="Reference sprite for pure white hex (default: idle-0 -> #fdfaff)")
    p_wh.add_argument("--white-hex", type=str, default=None, help="Explicit pure white hex (overrides --ref)")
    p_wh.add_argument("--no-preserve-shadow", action="store_true", help="Do not preserve continuous 1px upper-lash eye shadow")
    p_wh.add_argument("--out", type=Path, default=None, help="Output cleaned PNG path (must differ from input)")
    p_wh.set_defaults(func=cmd_whites)

    # 10. review-set
    p_rs = sub.add_parser(
        "review-set",
        help="Build isolated clean-review dataset (orig, clean, changed, uncertain + manifest.json) for the pixel editor.",
        description=(
            "Create a standalone review directory containing editable copies of cleaned sprites,\n"
            "read-only .orig.png references, pixel-diff .changed.png and .uncertain.png overlays,\n"
            "and a manifest.json for side-by-side compare mode in art/tools/editor/.\n"
            "Never overwrites existing files unless --force is given (with automatic _backup/)."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p_rs.add_argument(
        "--orig",
        type=Path,
        nargs="+",
        action="extend",
        required=True,
        help="Original sprite directory(ies) or PNG file(s) (read-only)",
    )
    p_rs.add_argument(
        "--clean",
        type=Path,
        nargs="+",
        action="extend",
        required=True,
        help="Cleaned sprite directory(ies) or PNG file(s) (e.g. art/source/whites)",
    )
    p_rs.add_argument(
        "--out",
        type=Path,
        default=REPO_ROOT / "art" / "source" / "clean-review",
        help="Output review directory (default: art/source/clean-review)",
    )
    p_rs.add_argument(
        "--uncertain",
        type=Path,
        nargs="+",
        action="extend",
        default=None,
        help="Optional whites/speckle JSON file(s) or directory with uncertain pixel coordinates",
    )
    p_rs.add_argument(
        "--force",
        action="store_true",
        help="Backup existing targets to <out>/_backup/<timestamp>/ before overwriting",
    )
    p_rs.add_argument("--who", default=None, help="Optional group label override for all frames")
    p_rs.add_argument("--ms", type=int, default=650, help="Default frame duration ms in manifest (default: 650)")
    p_rs.set_defaults(func=cmd_review_set)
    # 11. from-clip
    p_clip = sub.add_parser(
        "from-clip",
        help="Convert fixed-camera AI video clip into separate ref & style-locked final keyframes + clean-review set.",
        description=(
            "Decoupled AI Video -> Pixel-Art Clip Pipeline:\n"
            "  1. Auto-detect pixel scale & grid phase from frame 0 + --ref-start (or use explicit --scale N)\n"
            "  2. Chroma key (--bg 00ff00) + 1px anti-spill suppression + inner-core mode/median + palette lock\n"
            "  3. Pose-change keyframe selection (2-8 keys, default auto 3-5, 200-400ms cadence, peak shake proposal)\n"
            "  4. Separate video reference (`ref/`) and style-locked editable final (`final/` & `key-XX.png`)\n"
            "  5. Steady-state locking + optional --face-parts + 1px outline + whites + speckle + blurry hints\n"
            "  6. Auto-register clean-review manifest (`review/manifest.json`: left=video ref, right=editable final)."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p_clip.add_argument("video", type=Path, help="Input video file (.mp4/.mov/.webm) or directory of PNG frames")
    p_clip.add_argument("--ref-start", type=Path, required=True, help="Native start-pose reference sprite PNG (e.g. idle-0.png)")
    p_clip.add_argument("--ref-end", type=Path, default=None, help="Optional native end-pose reference sprite PNG")
    p_clip.add_argument("--scale", type=str, default=None, help="Pixel grid scale (e.g. 8, 12, or omit/'auto' to auto-detect)")
    p_clip.add_argument("--bg", type=str, default="00ff00", help="Flat chromakey background color (e.g. 00ff00, #00ff00, white, auto)")
    p_clip.add_argument("--bg-tol", type=float, default=68.0, help="Chroma key Euclidean RGB tolerance (default: 68)")
    p_clip.add_argument("--keys", type=int, default=None, help="Target keyframe count (supports 2-8+; default: auto 3-5)")
    p_clip.add_argument("--fps", type=float, default=None, help="Optional decode/override FPS (default: probe video)")
    p_clip.add_argument("--roi", type=parse_box, default=None, help="Optional crop ROI x0,y0,x1,y1 in video coordinates")
    p_clip.add_argument("--canvas", type=parse_canvas, default=None, help="Optional native output canvas WxH (default: max of refs)")
    p_clip.add_argument("--baseline", type=int, default=None, help="Foot baseline row (default: canvas_h - 1)")
    p_clip.add_argument("--color-thresh", type=float, default=42.0, help="Euclidean RGB threshold for new colors (default: 42)")
    p_clip.add_argument("--max-colors", type=int, default=48, help="Max total palette colors (default: 48)")
    p_clip.add_argument("--max-new-colors", type=int, default=2, help="Max non-idle new colors allowed on final frames (default: 2)")
    p_clip.add_argument("--steady-thresh", type=float, default=26.0, help="RGB diff threshold for steady-state region locking (default: 26)")
    p_clip.add_argument("--no-steady-lock", action="store_true", help="Disable steady-state locking against reference")
    p_clip.add_argument("--face-parts", type=str, default=None, help="Optional puppet face override, e.g. eyes=closed,mouth=open")
    p_clip.add_argument("--face-parts-frames", type=str, default="all", help="Which keyframes get --face-parts: all|non-start|peak|0,1,2 (default: all)")
    p_clip.add_argument("--rig", type=Path, default=DEFAULT_RIG, help="rig.json for --face-parts anchors")
    p_clip.add_argument("--puppet-src", type=Path, default=None, help="Puppet parts directory (default: auto-detect)")
    p_clip.add_argument("--no-outline-complete", action="store_true", help="Disable 1px outer outline gap completion")
    p_clip.add_argument("--no-whites-clean", action="store_true", help="Disable whites cleanup pass")
    p_clip.add_argument("--no-speckle-clean", action="store_true", help="Disable high-confidence speckle cleanup on final frames")
    p_clip.add_argument("--no-review-set", action="store_true", help="Skip generating clean-review editor manifest")
    p_clip.add_argument("--review-dir", type=Path, default=None, help="Output directory for clean-review manifest (default: <out-dir>/review)")
    p_clip.add_argument("--who", default="big", help="Group label in clean-review manifest (default: big)")
    p_clip.add_argument("--no-peak-shake", action="store_true", help="Omit playback shake proposal on peak keyframe in timing.json")
    p_clip.add_argument("--min-ms", type=int, default=200, help="Min suggested keyframe duration ms (default: 200)")
    p_clip.add_argument("--max-ms", type=int, default=400, help="Max suggested keyframe duration ms (default: 400)")
    p_clip.add_argument("--compare-scale", type=int, default=8, help="Scale for compare PNG & preview GIF (default: 8)")
    p_clip.add_argument("--out-dir", type=Path, default=None, help="Output directory for keyframes, timing.json, compare PNG, GIF")
    p_clip.set_defaults(func=cmd_from_clip)

    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
