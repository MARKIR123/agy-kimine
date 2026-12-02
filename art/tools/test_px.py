#!/usr/bin/env python3
"""
Unit tests for art/tools/px.py and art/tools/pxlib/ using purely synthetic images.
Does NOT depend on art/source/ or SAM3/PyTorch.

Usage:
    python art/tools/test_px.py
    python -m unittest art/tools/test_px.py -v
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check as sprite_check  # noqa: E402
import px  # noqa: E402
from pxlib import (  # noqa: E402
    apply_steady_lock,
    build_turnaround_sheets,
    check_height_alignment,
    clean_eye_whites,
    clean_whites,
    count_and_complete_outer_outline,
    detect_grid_params,
    detect_speckles,
    downsample_on_grid,
    encode_frames_to_mp4,
    load_palette,
    prep_reference_image,
    quantize_to_ref_palette,
    remove_white_background,
    scale_sprite_checked,
)


INK = (27, 20, 46, 255)
HAIR = (166, 164, 254, 255)
SKIN = (254, 234, 225, 255)
WHITE_CLOTH = (253, 250, 255, 255)
ROSE = (244, 106, 158, 255)
AMBER = (255, 218, 96, 255)
PURE_WHITE = (255, 255, 255)


def make_synthetic_sprite(w: int = 24, h: int = 32) -> np.ndarray:
    """Build a crisp synthetic character with dark outline, hair, skin, eyes, and white socks."""
    arr = np.zeros((h, w, 4), dtype=np.uint8)
    # Head (y=4..16, x=5..18)
    arr[4:17, 5:19] = INK
    arr[5:16, 6:18] = SKIN
    arr[5:10, 6:18] = HAIR
    arr[10:12, 11:13] = HAIR  # center bang
    # Default eyes (y=11..13)
    arr[11:14, 7:10] = ROSE
    arr[11:14, 14:17] = AMBER
    # Body + white socks with a 1px doorway gap in the outline to test pinch barrier!
    arr[17:29, 7:17] = INK
    arr[18:24, 8:16] = HAIR
    arr[24:28, 8:16] = WHITE_CLOTH
    # Deliberately open a 1px white highlight doorway on the left edge of the white sock
    arr[26, 7] = WHITE_CLOTH
    return arr


def render_drifting_grid(native_rgba: np.ndarray, nominal_scale: float = 8.0) -> Image.Image:
    """
    Render native sprite onto flat white background using slightly non-uniform
    cell widths (alternating 7, 8, 9 px -> ~8.0 avg with subpixel drift) to test
    edge-locked grid detection & recovery.
    """
    h, w = native_rgba.shape[:2]
    pad = 3
    pw, ph = w + pad * 2, h + pad * 2
    full = np.full((ph, pw, 3), 255, dtype=np.uint8)
    m = native_rgba[..., 3] > 0
    full[pad : pad + h, pad : pad + w][m] = native_rgba[..., :3][m]

    # Slightly drifting cell widths (7/8/9 cycle with mean ~8.0)
    x_widths = [int(round(nominal_scale + ((i % 3) - 1) * 0.5)) for i in range(pw)]
    y_widths = [int(round(nominal_scale + (((i + 1) % 3) - 1) * 0.5)) for i in range(ph)]
    out_w = sum(x_widths)
    out_h = sum(y_widths)
    canvas = np.full((out_h, out_w, 3), 255, dtype=np.uint8)

    cy = 0
    for iy, ch in enumerate(y_widths):
        cx = 0
        for ix, cw in enumerate(x_widths):
            canvas[cy : cy + ch, cx : cx + cw] = full[iy, ix]
            cx += cw
        cy += ch
    return Image.fromarray(canvas)


class TestPxPipeline(unittest.TestCase):
    def test_prep_ref_integer_upscale_and_white_bg(self):
        sp = Image.fromarray(make_synthetic_sprite())
        ref = prep_reference_image(sp, scale=6, bg="white", pad_native=2)
        self.assertEqual(ref.size, ((24 + 4) * 6, (32 + 4) * 6))
        self.assertEqual(ref.mode, "RGB")
        # Corner must be pure white
        self.assertEqual(ref.getpixel((0, 0)), PURE_WHITE)
        # Fixed 9:16-like frame placement centers integer-scaled sprite cleanly
        framed = prep_reference_image(sp, scale=10, bg="00ff00", frame_size=(360, 640))
        self.assertEqual(framed.size, (360, 640))
        self.assertEqual(framed.getpixel((0, 0)), (0, 255, 0))
        with self.assertRaises(ValueError):
            prep_reference_image(sp, scale=0)

    def test_grid_detection_and_subpixel_drift_recovery(self):
        sp = make_synthetic_sprite()
        drifting_im = render_drifting_grid(sp, nominal_scale=8.0)
        ginfo = detect_grid_params(drifting_im, min_scale=5.0, max_scale=12.0)
        self.assertAlmostEqual(ginfo["sx"], 8.0, delta=0.6)
        self.assertAlmostEqual(ginfo["sy"], 8.0, delta=0.6)
        sampled = downsample_on_grid(drifting_im, ginfo, search_radius=1.8)
        # Verify rose and amber eye colors survive inner-core median sampling
        rose_hits = np.sum(np.all(sampled == np.array(ROSE[:3], dtype=np.uint8), axis=-1))
        amber_hits = np.sum(np.all(sampled == np.array(AMBER[:3], dtype=np.uint8), axis=-1))
        self.assertGreaterEqual(int(rose_hits), 4)
        self.assertGreaterEqual(int(amber_hits), 4)

    def test_white_bg_removal_preserves_interior_white_via_pinch_barrier(self):
        sp = make_synthetic_sprite()
        # Composite onto pure white background
        rgb = np.full((sp.shape[0], sp.shape[1], 3), 255, dtype=np.uint8)
        m = sp[..., 3] > 0
        rgb[m] = sp[m, :3]

        cleaned = remove_white_background(rgb)
        # Exterior border must be transparent
        self.assertEqual(int(cleaned[0, 0, 3]), 0)
        self.assertEqual(int(cleaned[26, 2, 3]), 0)
        # Interior white sock (x=8..15, y=25..27) MUST stay opaque despite 1px doorway at (7,26)!
        sock_alpha = cleaned[25:28, 9:15, 3]
        self.assertTrue(np.all(sock_alpha == 255))

    def test_palette_locking_snaps_near_and_reports_outliers(self):
        ref_pal = np.array([INK[:3], HAIR[:3], SKIN[:3], WHITE_CLOTH[:3]], dtype=np.uint8)
        img = np.zeros((10, 10, 4), dtype=np.uint8)
        # Near-HAIR pixels (dist ~10) should snap to HAIR with no new color
        img[1:5, 1:5] = (170, 160, 250, 255)
        # Genuine bright-emerald outlier cluster (4x4 = 16 px, dist > 100) should be preserved
        img[5:9, 5:9] = (20, 220, 90, 255)

        quant, new_cols = quantize_to_ref_palette(img, ref_pal, new_color_thresh=40.0, max_colors=8)
        self.assertTrue(np.array_equal(quant[2, 2, :3], np.array(HAIR[:3], dtype=np.uint8)))
        self.assertEqual(len(new_cols), 1)
        self.assertEqual(new_cols[0], (20, 220, 90))

    def test_integer_scale_constraint_and_explicit_resize_warning(self):
        sp = Image.fromarray(make_synthetic_sprite(24, 32))
        # Exact 2x integer target -> cleanly upscaled, no warning
        up2, w2 = scale_sprite_checked(sp, target_h=64)
        self.assertEqual(up2.size, (48, 64))
        self.assertIsNone(w2)

        # Non-integer target_h without explicit resize_to -> keeps native 24x32 + note
        kept, w_keep = scale_sprite_checked(sp, target_h=40, resize_to=None)
        self.assertEqual(kept.size, (24, 32))
        self.assertIsNotNone(w_keep)
        self.assertIn("--resize-to 40", w_keep)

        # Explicit non-integer --resize-to -> rescales AND emits warning
        resized, w_res = scale_sprite_checked(sp, resize_to=40)
        self.assertEqual(resized.height, 40)
        self.assertIsNotNone(w_res)
        self.assertIn("WARNING", w_res)

    def test_cli_cut_part_writes_anchor_to_rig_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            base_arr = make_synthetic_sprite(24, 32)
            src_arr = base_arr.copy()
            # Replace eyes with closed ink lines
            src_arr[11:14, 7:10] = SKIN
            src_arr[11:14, 14:17] = SKIN
            src_arr[12, 7:10] = INK
            src_arr[12, 14:17] = INK

            base_p = td / "idle-0.png"
            src_p = td / "closed.png"
            out_p = td / "parts" / "eyes" / "closed.png"
            rig_p = td / "rig.json"
            Image.fromarray(base_arr).save(base_p)
            Image.fromarray(src_arr).save(src_p)

            rc = px.main([
                "cut-part", str(src_p),
                "--slot", "eyes", "--name", "closed",
                "--ref", str(base_p),
                "--rig", str(rig_p),
                "--window", "6,10,18,15",
                "--no-align",
                "--out", str(out_p),
            ])
            self.assertEqual(rc, 0)
            self.assertTrue(out_p.exists())
            chk = sprite_check.check_sprite(out_p)
            self.assertTrue(chk["pass"])
            rig = json.loads(rig_p.read_text(encoding="utf-8"))
            self.assertIn("eyes/closed", rig["parts"])
            self.assertEqual(rig["parts"]["eyes/closed"]["anchor"], [6, 10])

    def test_cli_from_gen_and_from_video_with_editor_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            sp = make_synthetic_sprite(24, 32)
            ref_p = td / "idle-0.png"
            Image.fromarray(sp).save(ref_p)

            # 1. Test from-gen + --editor
            gen_im = render_drifting_grid(sp, nominal_scale=8.0)
            gen_p = td / "gen.png"
            gen_im.save(gen_p)
            ed_root = td / "source"
            out_gen = ed_root / "big" / "test_pose-0.png"

            rc_gen = px.main([
                "from-gen", str(gen_p),
                "--ref", str(ref_p),
                "--canvas", "24x32",
                "--baseline", "28",
                "--out", str(out_gen),
                "--editor", "--editor-root", str(ed_root),
                "--who", "big", "--anim", "test_pose", "--frame-n", "0",
            ])
            self.assertEqual(rc_gen, 0)
            self.assertTrue(out_gen.exists())
            manifest_p = ed_root / "edit" / "manifest.json"
            self.assertTrue(manifest_p.exists())
            manifest = json.loads(manifest_p.read_text(encoding="utf-8"))
            self.assertEqual(len(manifest["frames"]), 1)
            entry = manifest["frames"][0]
            self.assertEqual(entry["sprite"], "big/test_pose-0.png")
            self.assertTrue((ed_root / entry["ref"]).exists())
            self.assertTrue((ed_root / entry["diff"]).exists())

            # 2. Test from-video (non-SAM path) preserving native size on non-integer target
            vid_im = prep_reference_image(Image.fromarray(sp), scale=4, bg="white", pad_native=2)
            vid_p = td / "frame.png"
            vid_im.save(vid_p)
            out_vid = td / "vid_out.png"
            rc_vid = px.main([
                "from-video", str(vid_p),
                "--roi", f"0,0,{vid_im.width},{vid_im.height}",
                "--scale", "4",
                "--ref", str(ref_p),
                "--target-height", "40",
                "--out", str(out_vid),
            ])
            self.assertEqual(rc_vid, 0)
            with Image.open(out_vid) as vid_out_im:
                # Non-integer 40px target was NOT forced: native height <= 32 preserved
                self.assertLessEqual(vid_out_im.height, 32)

    def test_model_sheet_generation_and_height_alignment_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            front_arr = make_synthetic_sprite(24, 32)
            # Aligned back view: top shifted by +1px (within <= 1px tolerance), bottom identical
            back_ok = front_arr.copy()
            back_ok[4, :] = 0
            # Misaligned side view: top shifted down by +3px (> 1px tolerance -> MUST fail!)
            side_bad = np.zeros_like(front_arr)
            side_bad[7:29, :] = front_arr[4:26, :]

            f_p = td / "front.png"
            b_p = td / "back.png"
            s_bad_p = td / "side_bad.png"
            out_dir = td / "sheet"
            Image.fromarray(front_arr).save(f_p)
            Image.fromarray(back_ok).save(b_p)
            Image.fromarray(side_bad).save(s_bad_p)

            # 1. Direct alignment check fails when height line deviates > 1px
            ok_bad, rows_bad = check_height_alignment(
                {"front": Image.fromarray(front_arr), "side": Image.fromarray(side_bad)},
                ref_view="front",
                max_diff=1,
            )
            self.assertFalse(ok_bad)
            self.assertTrue(any((not r["ok"]) and r["landmark"] == "ahoge_top" for r in rows_bad))

            # 2. CLI `px.py model-sheet` returns non-zero when misaligned view is passed
            rc_fail = px.main([
                "model-sheet",
                "--front", str(f_p),
                "--side", str(s_bad_p),
                "--back", str(b_p),
                "--out-dir", str(out_dir),
            ])
            self.assertNotEqual(rc_fail, 0)

            # 3. CLI `px.py model-sheet` succeeds when views align within <= 1px and outputs all 3 sheets
            rc_ok = px.main([
                "model-sheet",
                "--front", str(f_p),
                "--side", str(b_p),
                "--back", str(b_p),
                "--out-dir", str(out_dir),
                "--scale", "4",
                "--gap", "4",
            ])
            self.assertEqual(rc_ok, 0)
            for fname in ("turnaround-native.png", "turnaround-8x.png", "turnaround-gen.png"):
                self.assertTrue((out_dir / fname).exists(), f"Missing {fname}")
            with Image.open(out_dir / "turnaround-native.png") as nat:
                # 3 views * 24 + 2 gaps * 4 = 80
                self.assertEqual(nat.size, (80, 32))
                self.assertEqual(nat.getpixel((0, 0))[3], 0)
            with Image.open(out_dir / "turnaround-gen.png") as gen:
                self.assertEqual(gen.getpixel((0, 0)), PURE_WHITE)

            # 4. Omitting --side succeeds with a placeholder slot in turnaround-8x.png
            out_placeholder = td / "sheet_placeholder"
            rc_ph = px.main([
                "model-sheet",
                "--front", str(f_p),
                "--back", str(b_p),
                "--out-dir", str(out_placeholder),
                "--scale", "4",
                "--gap", "4",
            ])
            self.assertEqual(rc_ph, 0)
            self.assertTrue((out_placeholder / "turnaround-8x.png").exists())

    def test_speckle_detector_flags_asymmetric_bleed_and_protects_intentional_pixels(self):
        # Build a clean symmetric synthetic sprite (24x32) with flat skin, eyes + specular highlight,
        # symmetric intentional blush dots, and ONE asymmetric near-color compression speckle.
        arr = make_synthetic_sprite(24, 32)
        # Put high-contrast white eye specular highlight inside rose iris at (7, 11)
        arr[11, 7] = WHITE_CLOTH
        # Put symmetric intentional subtle shadow dots on BOTH cheeks: x=8 and mirrored x=15 (center=11.5)
        SYM_DOT = (247, 210, 204, 255)  # RGB dist ~32 to SKIN
        arr[14, 8] = SYM_DOT
        arr[14, 15] = SYM_DOT
        # Put ONE asymmetric compression speckle inside flat forehead/skin at (10, 14)
        arr[14, 10] = WHITE_CLOTH  # RGB dist 34 to SKIN, mirrored (13, 14) is SKIN!

        rep = detect_speckles(arr, dist_thresh=42.0, max_cluster_px=3, min_confidence=0.55)
        coords = {(it["x"], it["y"]): it for it in rep["items"]}

        # 1. Asymmetric compression speckle at (10, 14) MUST be detected with SKIN suggested
        self.assertIn((10, 14), coords)
        self.assertEqual(coords[(10, 14)]["suggested_hex"], "#feeae1")
        # 2. Dark outline pixels MUST NOT be flagged
        for (x, y) in coords:
            self.assertNotEqual(tuple(int(v) for v in arr[y, x]), INK)
        # 3. Eye specular highlight (7, 11) inside iris MUST NOT be flagged
        self.assertNotIn((7, 11), coords)
        # 4. Symmetric intentional dots (8, 14) and (15, 14) MUST NOT be flagged
        self.assertNotIn((8, 14), coords)
        self.assertNotIn((15, 14), coords)

        # 5. CLI `px.py speckle` writes review PNG & JSON without modifying input PNG
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            sp_p = td / "sample.png"
            out_png = td / "sample-review.png"
            out_json = td / "sample-review.json"
            Image.fromarray(arr).save(sp_p)
            before_bytes = sp_p.read_bytes()

            rc = px.main(["speckle", str(sp_p), "--out", str(out_png), "--json-out", str(out_json)])
            self.assertEqual(rc, 0)
            self.assertEqual(sp_p.read_bytes(), before_bytes)  # strictly read-only!
            self.assertTrue(out_png.exists())
            data = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertGreaterEqual(data["count"], 1)
            self.assertTrue(any(it["x"] == 10 and it["y"] == 14 for it in data["items"]))

    def test_eyewhite_cleanup_and_speckle_integration(self):
        # Synthetic open-eyed sprite (36x24) with heterochromia eyes enclosed by dark lashes,
        # neat 1px upper-lash lavender shadow band, eye specular highlights, and skin bleed in eye whites.
        arr = np.zeros((24, 36, 4), dtype=np.uint8)
        arr[2:22, 2:34] = SKIN
        arr[2, 2:34] = INK
        arr[21, 2:34] = INK
        arr[2:22, 2] = INK
        arr[2:22, 33] = INK

        LASH_SHADOW = (232, 224, 246, 255)  # #e8e0f6
        GOLD = (255, 218, 96, 255)  # #ffda60
        # Left eye (x=6..14, y=7..14): dark rim, sclera white, rose iris (x=10..12, y=9..12), highlight (10,9)
        arr[7, 6:15] = INK
        arr[8:15, 6] = INK
        arr[8:15, 14] = INK
        arr[14, 6:15] = INK
        arr[8:14, 7:14] = WHITE_CLOTH
        arr[8, 7:10] = LASH_SHADOW  # neat 3px horizontal shadow band right under upper lash -> MUST be preserved!
        arr[9:13, 10:13] = ROSE
        arr[10, 11] = INK  # pupil
        arr[9, 10] = WHITE_CLOTH  # eye specular highlight
        # Inject skin-color bleed INSIDE left eye white at (8, 11) and (8, 12)
        arr[11, 8] = SKIN
        arr[12, 8] = SKIN

        # Right eye (x=21..29, y=7..14): dark rim, sclera white, gold iris (x=23..25, y=9..12), highlight (23,9)
        arr[7, 21:30] = INK
        arr[8:15, 21] = INK
        arr[8:15, 29] = INK
        arr[14, 21:30] = INK
        arr[8:14, 22:29] = WHITE_CLOTH
        arr[8, 26:29] = LASH_SHADOW  # neat 3px shadow band -> MUST be preserved!
        arr[9:13, 23:26] = GOLD
        arr[10, 24] = INK  # pupil
        arr[9, 23] = WHITE_CLOTH  # highlight
        # Inject pink bleed INSIDE right eye white at (27, 11)
        arr[11, 27] = (247, 210, 204, 255)

        res = clean_eye_whites(arr, preserve_shadow=True)
        self.assertEqual(res["eyes_found"], 2)
        self.assertEqual(res["white_hex"], "#fdfaff")
        cleaned = res["cleaned_rgba"]

        # 1. All 3 bleed pixels inside sclera MUST be cleaned to #fdfaff
        self.assertEqual(tuple(int(v) for v in cleaned[11, 8]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[12, 8]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[11, 27]), WHITE_CLOTH)
        self.assertEqual(res["changed_count"], 3)

        # 2. Irises, pupils, specular highlights, dark lashes, and neat upper-lash shadow band MUST be untouched
        self.assertEqual(tuple(int(v) for v in cleaned[11, 10]), ROSE)
        self.assertEqual(tuple(int(v) for v in cleaned[10, 11]), INK)
        self.assertEqual(tuple(int(v) for v in cleaned[9, 10]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[11, 23]), GOLD)
        self.assertEqual(tuple(int(v) for v in cleaned[10, 24]), INK)
        self.assertEqual(tuple(int(v) for v in cleaned[9, 23]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[8, 8]), LASH_SHADOW)
        self.assertEqual(tuple(int(v) for v in cleaned[8, 27]), LASH_SHADOW)
        self.assertGreaterEqual(res["preserved_shadow_count"], 6)

        # 3. Speckle detector integration MUST flag all 3 eye-white bleed pixels at high confidence (>= 0.90)
        sp_rep = detect_speckles(arr)
        sp_coords = {(it["x"], it["y"]): it for it in sp_rep["items"]}
        for pt in ((8, 11), (8, 12), (27, 11)):
            self.assertIn(pt, sp_coords)
            self.assertGreaterEqual(sp_coords[pt]["confidence"], 0.90)
            self.assertIn("eyewhite_bleed", sp_coords[pt]["reasons"])
        # Iris, pupil, highlight MUST NOT be flagged
        for safe_pt in ((10, 9), (11, 10), (10, 11), (23, 9), (24, 10), (23, 11)):
            self.assertNotIn(safe_pt, sp_coords)

        # 4. CLI `px.py eyewhite` writes new file without altering original, and refuses in-place overwrite
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            src_p = td / "eyes_in.png"
            out_p = td / "eyes_clean.png"
            Image.fromarray(arr).save(src_p)
            orig_bytes = src_p.read_bytes()

            rc_overwrite = px.main(["eyewhite", str(src_p), "--out", str(src_p)])
            self.assertNotEqual(rc_overwrite, 0)

            rc = px.main(["eyewhite", str(src_p), "--out", str(out_p)])
            self.assertEqual(rc, 0)
            self.assertEqual(src_p.read_bytes(), orig_bytes)
            with Image.open(out_p) as im_out:
                self.assertEqual(im_out.getpixel((8, 11)), WHITE_CLOTH)
                self.assertEqual(im_out.getpixel((27, 11)), WHITE_CLOTH)

    def test_whites_cleanup_protects_thighs_and_hands_and_integrates_speckle(self):
        # Synthetic full-body sprite (48x80) with:
        # - White skirt ruffle (y=46..51) with a peach bleed dot -> cleaned
        # - Hand off to the left (x=4..9, y=42..47, skin-dominant) -> MUST stay skin
        # - Exposed bare thighs (y=53..57, skin-dominant) above dark sock cuff (y=58) -> MUST stay skin
        # - White socks below sock cuff (y=59..68) with lavender shadow (#e8e0f6) + peach bleed -> bleed cleaned, shadow kept
        # - Dark shoes (y=69..77) with enclosed white vamp (y=70) containing 1 peach bleed -> cleaned
        arr = np.zeros((80, 48, 4), dtype=np.uint8)
        LAV_SH = (232, 224, 246, 255)  # #e8e0f6
        PINK_BLEED = (247, 210, 204, 255)

        # Dark upper body block (y=36..45)
        arr[36:46, 12:36] = INK

        # Hand on left (x=4..9, y=42..47), enclosed by dark outline, skin-dominant
        arr[41:49, 3:11] = INK
        arr[42:48, 4:10] = SKIN

        # White skirt ruffle (y=46..51), enclosed by dark outline
        arr[45:53, 10:38] = INK
        arr[46:52, 11:37] = WHITE_CLOTH
        arr[48, 22] = SKIN  # bleed inside white skirt ruffle -> MUST be cleaned!

        # Two legs (left x=14..21, right x=26..33):
        for lx0, lx1 in ((14, 22), (26, 34)):
            # Exposed thighs (y=53..57) bordered by dark outline on sides
            arr[52:78, lx0 - 1] = INK
            arr[52:78, lx1] = INK
            arr[53:58, lx0:lx1] = SKIN
            # Dark sock cuff outline at y=58
            arr[58, lx0 - 1:lx1 + 1] = INK
            # White sock below cuff (y=59..68) with lavender shadow band at y=60 and peach bleed dots
            arr[59:69, lx0:lx1] = WHITE_CLOTH
            arr[60, lx0:lx1] = LAV_SH  # original lavender shadow -> MUST be preserved!
            arr[63, lx0 + 2] = SKIN  # bleed inside white sock -> MUST be cleaned!
            arr[64, lx0 + 3] = PINK_BLEED  # pink bleed inside white sock -> MUST be cleaned!
            # Dark shoes (y=69..77) with enclosed white vamp at y=70
            arr[69:78, lx0 - 1:lx1 + 1] = INK
            arr[70, lx0 + 1:lx1 - 1] = WHITE_CLOTH
            arr[70, lx0 + 3] = SKIN  # bleed inside shoe white vamp -> MUST be cleaned!

        res = clean_whites(arr, regions=("socks", "shoes", "clothes"))
        cleaned = res["cleaned_rgba"]

        # 1. Bleed inside skirt, socks, and shoes MUST be cleaned to white scale (#fdfaff / #e8e0f6)
        self.assertEqual(tuple(int(v) for v in cleaned[48, 22]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[63, 16]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[63, 28]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[70, 17]), WHITE_CLOTH)
        self.assertEqual(tuple(int(v) for v in cleaned[70, 29]), WHITE_CLOTH)
        self.assertIn(tuple(int(v) for v in cleaned[64, 17]), (WHITE_CLOTH, LAV_SH))
        self.assertGreaterEqual(res["by_region"]["socks"], 4)
        self.assertGreaterEqual(res["by_region"]["shoes"], 2)
        self.assertGreaterEqual(res["by_region"]["clothes"], 1)

        # 2. Original lavender sock shadow MUST be preserved untouched
        self.assertEqual(tuple(int(v) for v in cleaned[60, 16]), LAV_SH)
        self.assertEqual(tuple(int(v) for v in cleaned[60, 28]), LAV_SH)

        # 3. Real skin (hand AND both exposed thighs above sock cuff) MUST stay 100% untouched!
        self.assertTrue((cleaned[42:48, 4:10] == np.array(SKIN, dtype=np.uint8)).all())
        self.assertTrue((cleaned[53:58, 14:22] == np.array(SKIN, dtype=np.uint8)).all())
        self.assertTrue((cleaned[53:58, 26:34] == np.array(SKIN, dtype=np.uint8)).all())

        # 4. Speckle integration MUST flag sock/shoe/clothes skin bleed at high confidence (>= 0.90)
        sp_rep = detect_speckles(arr)
        sp_coords = {(it["x"], it["y"]): it for it in sp_rep["items"]}
        for pt in ((22, 48), (16, 63), (28, 63), (17, 70), (29, 70)):
            self.assertIn(pt, sp_coords)
            self.assertGreaterEqual(sp_coords[pt]["confidence"], 0.90)
        # Real thigh & hand skin MUST NOT be flagged as white_fabric_bleed
        for real_skin_pt in ((6, 44), (17, 55), (29, 55)):
            if real_skin_pt in sp_coords:
                self.assertFalse(any(r.startswith("white_fabric_bleed") for r in sp_coords[real_skin_pt]["reasons"]))

        # 5. CLI `px.py whites` writes new file without modifying original
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            src_p = td / "body_in.png"
            out_p = td / "body_clean.png"
            Image.fromarray(arr).save(src_p)
            orig_bytes = src_p.read_bytes()
            rc = px.main(["whites", str(src_p), "--out", str(out_p)])
            self.assertEqual(rc, 0)
            self.assertEqual(src_p.read_bytes(), orig_bytes)
            with Image.open(out_p) as im_out:
                self.assertEqual(im_out.getpixel((16, 63)), WHITE_CLOTH)
                self.assertEqual(im_out.getpixel((17, 55)), SKIN)

    def test_review_set_builds_manifest_overlays_and_protects_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            orig_big = td / "orig" / "big"
            orig_eyes = td / "orig" / "puppet" / "parts" / "eyes"
            clean_dir = td / "clean"
            out_dir = td / "clean-review"
            orig_big.mkdir(parents=True)
            orig_eyes.mkdir(parents=True)
            (clean_dir / "big").mkdir(parents=True)
            (clean_dir / "eyes").mkdir(parents=True)

            # Frame 1: big/idle-0.png (6x6, 2 pixels changed between orig and clean)
            orig1 = np.zeros((6, 6, 4), dtype=np.uint8)
            orig1[1:5, 1:5] = WHITE_CLOTH
            orig1[2, 2] = SKIN
            orig1[3, 3] = SKIN
            clean1 = orig1.copy()
            clean1[2, 2] = WHITE_CLOTH
            clean1[3, 3] = WHITE_CLOTH

            Image.fromarray(orig1).save(orig_big / "idle-0.png")
            Image.fromarray(clean1).save(clean_dir / "big" / "idle-0.png")

            # Frame 2: eyes/happy_1.png (4x4, 1 pixel changed)
            orig2 = np.zeros((4, 4, 4), dtype=np.uint8)
            orig2[1:3, 1:3] = SKIN
            clean2 = orig2.copy()
            clean2[1, 1] = WHITE_CLOTH
            Image.fromarray(orig2).save(orig_eyes / "happy_1.png")
            Image.fromarray(clean2).save(clean_dir / "eyes" / "happy_1.png")

            # Uncertain JSON (speckle/whites format)
            unc_json = td / "uncertain.json"
            unc_json.write_text(
                json.dumps(
                    {
                        "big/idle-0.png": {"uncertain": [{"x": 4, "y": 4, "region": "socks"}]},
                        "happy_1.png": {"items": [{"x": 2, "y": 2, "confidence": 0.7}]},
                    }
                ),
                encoding="utf-8",
            )

            rc = px.main(
                [
                    "review-set",
                    "--orig",
                    str(orig_big),
                    str(orig_eyes),
                    "--clean",
                    str(clean_dir),
                    "--out",
                    str(out_dir),
                    "--uncertain",
                    str(unc_json),
                ]
            )
            self.assertEqual(rc, 0)

            manifest_p = out_dir / "manifest.json"
            self.assertTrue(manifest_p.exists())
            manifest = json.loads(manifest_p.read_text(encoding="utf-8"))
            self.assertEqual(manifest["mode"], "clean-review")
            self.assertEqual(len(manifest["frames"]), 2)
            self.assertEqual(manifest["idle"].get("big"), "big/idle-0.png")

            f_big = next(f for f in manifest["frames"] if f["sprite"] == "big/idle-0.png")
            self.assertEqual(f_big["ref"], "big/idle-0.orig.png")
            self.assertEqual(f_big["orig"], "big/idle-0.orig.png")
            self.assertEqual(f_big["changed"], "big/idle-0.changed.png")
            self.assertEqual(f_big["uncertain"], "big/idle-0.uncertain.png")
            self.assertEqual(f_big["changedCount"], 2)
            self.assertEqual(f_big["uncertainCount"], 1)
            self.assertEqual(f_big["baseline"], 4)

            # Verify changed.png marks exactly (2,2) and (3,3), uncertain.png marks (4,4)
            chg_arr = np.array(Image.open(out_dir / f_big["changed"]).convert("RGBA"))
            self.assertEqual(int((chg_arr[..., 3] > 0).sum()), 2)
            self.assertGreater(int(chg_arr[2, 2, 3]), 0)
            self.assertGreater(int(chg_arr[3, 3, 3]), 0)
            unc_arr = np.array(Image.open(out_dir / f_big["uncertain"]).convert("RGBA"))
            self.assertEqual(int((unc_arr[..., 3] > 0).sum()), 1)
            self.assertGreater(int(unc_arr[4, 4, 3]), 0)

            # Re-running without --force MUST refuse to overwrite
            rc_dup = px.main(
                [
                    "review-set",
                    "--orig",
                    str(orig_big),
                    str(orig_eyes),
                    "--clean",
                    str(clean_dir),
                    "--out",
                    str(out_dir),
                ]
            )
            self.assertNotEqual(rc_dup, 0)

            # Re-running WITH --force backs up existing files to _backup/<ts>/ first
            rc_force = px.main(
                [
                    "review-set",
                    "--orig",
                    str(orig_big),
                    str(orig_eyes),
                    "--clean",
                    str(clean_dir),
                    "--out",
                    str(out_dir),
                    "--force",
                ]
            )
            self.assertEqual(rc_force, 0)
            backups = list((out_dir / "_backup").glob("*/big/idle-0.png"))
            self.assertEqual(len(backups), 1)
            manifest_backups = list((out_dir / "_backup").glob("*/manifest.json"))
            self.assertEqual(len(manifest_backups), 1)

    def test_from_clip_synthetic_mp4_known_grid_drift_keys_and_steady_lock(self):
        """
        End-to-end test of `px.py from-clip` on a synthetic h264 MP4 rendered on #00FF00:
          1. Known grid (--scale 8 --bg 00ff00) recovers exact native colors & suppresses green spill
          2. Global frame drift (e.g. +5px/-3px video shift) snaps cleanly onto grid origin
          3. Keyframe count selection (--keys 3) picks start/mid/peak and writes timing.json + compare + GIF
          4. Steady-state locking preserves untouched static regions byte-for-byte from ref_start
        """
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            # Base sprite (24x32) with solid outline (close the 1px doorway on synthetic sprite)
            base = make_synthetic_sprite(24, 32)
            base[26, 7] = INK
            ref_start_p = td / "idle-0.png"
            Image.fromarray(base).save(ref_start_p)

            # Build a 3-stage pose sequence: idle -> mid-raise -> peak raised arms + closed eyes
            mid = base.copy()
            # Raise two small arms on sides (x=3..5, y=12..17 and x=19..21, y=12..17)
            mid[12:18, 3:6] = INK
            mid[13:17, 4:5] = WHITE_CLOTH
            mid[12:18, 18:21] = INK
            mid[13:17, 19:20] = WHITE_CLOTH

            peak = base.copy()
            # High raised arms overhead (y=1..12) + closed sleepy eyes
            peak[1:13, 3:6] = INK
            peak[2:12, 4:5] = WHITE_CLOTH
            peak[1:13, 18:21] = INK
            peak[2:12, 19:20] = WHITE_CLOTH
            peak[11:14, 7:10] = SKIN
            peak[11:14, 14:17] = SKIN
            peak[12, 7:10] = INK
            peak[12, 14:17] = INK
            ref_end_p = td / "stretch-end.png"
            Image.fromarray(peak).save(ref_end_p)

            # Render 18-frame 8x green-screen (#00FF00) video with global drift & slight noise on static skirt/socks
            scale = 8
            pad_nat = 6
            vw = (24 + pad_nat * 2) * scale
            vh = (32 + pad_nat * 2) * scale
            green = np.array([0, 255, 0], dtype=np.uint8)
            frames = []
            seq = (
                [(base, 0, 0)] * 5
                + [(mid, 4, -3)] * 5
                + [(peak, -5, 4)] * 5
                + [(mid, 2, -2)] * 3
            )
            for idx, (sp_arr, dx_v, dy_v) in enumerate(seq):
                canvas = np.broadcast_to(green, (vh, vw, 3)).copy()
                up = np.array(
                    Image.fromarray(sp_arr).resize((24 * scale, 32 * scale), Image.NEAREST),
                    dtype=np.uint8,
                )
                ox = pad_nat * scale + dx_v
                oy = pad_nat * scale + dy_v
                m = up[..., 3] > 0
                sub = canvas[oy : oy + 32 * scale, ox : ox + 24 * scale]
                sub[m] = up[m, :3]
                # Inject slight compression-like tint shift (+10 on hair/body) on moving frames to test steady-lock!
                if idx >= 5:
                    body_roi = canvas[oy + 19 * scale : oy + 23 * scale, ox + 9 * scale : ox + 15 * scale]
                    body_roi[:] = np.clip(body_roi.astype(np.int16) + np.array([8, -6, -4]), 0, 255).astype(np.uint8)
                frames.append(canvas)

            mp4_p = td / "synthetic_stretch.mp4"
            encode_frames_to_mp4(frames, mp4_p, fps=24.0, crf=18)

            out_dir = td / "clip_out"
            rc = px.main([
                "from-clip",
                str(mp4_p),
                "--ref-start", str(ref_start_p),
                "--ref-end", str(ref_end_p),
                "--scale", "8",
                "--bg", "00ff00",
                "--keys", "3",
                "--out-dir", str(out_dir),
                "--compare-scale", "4",
            ])
            self.assertEqual(rc, 0)

            timing_p = out_dir / "timing.json"
            self.assertTrue(timing_p.exists())
            self.assertTrue((out_dir / "compare-4x.png").exists())
            self.assertTrue((out_dir / "preview-4x.gif").exists())

            info = json.loads(timing_p.read_text(encoding="utf-8"))
            self.assertEqual(len(info["keys"]), 3)
            self.assertTrue(info["style_summary"]["all_check_pass"])
            self.assertEqual(info["style_summary"]["total_outline_breaks_after"], 0)

            # Verify drift was actually tracked on shifted keyframes (frame >= 5 had nonzero drift)
            drifts = [k["drift_px"] for k in info["keys"]]
            self.assertTrue(any(abs(d[0]) >= 2.0 or abs(d[1]) >= 2.0 for d in drifts))

            # Verify known-grid accuracy on key-00 (should recover exact idle-0 rose & amber eyes!)
            k0 = np.array(Image.open(out_dir / "key-00.png").convert("RGBA"), dtype=np.uint8)
            self.assertEqual(tuple(int(v) for v in k0[12, 8]), ROSE)
            self.assertEqual(tuple(int(v) for v in k0[12, 15]), AMBER)
            # No green-screen leakage anywhere
            fg0 = k0[k0[..., 3] > 0][:, :3]
            self.assertFalse(np.any((fg0[:, 1].astype(np.int16) - np.maximum(fg0[:, 0], fg0[:, 2])) > 25))

            # Verify steady-state locking kept static white socks & body strictly identical to ref_start
            # even on the peak frame (which had +8/-6/-4 tint noise injected on the body!)
            peak_entry = max(info["keys"], key=lambda k: k["pose_diff_from_start"])
            k_peak = np.array(Image.open(out_dir / peak_entry["file"]).convert("RGBA"), dtype=np.uint8)
            self.assertTrue(np.array_equal(k_peak[25:28, 9:15], base[25:28, 9:15]))
            self.assertTrue(np.array_equal(k_peak[19:23, 9:15], base[19:23, 9:15]))
            # While the genuinely raised arms on the peak frame were NOT erased by steady-lock!
            self.assertGreater(int(np.sum(k_peak[2:12, 3:6, 3] > 0)), 18)

            # Verify --face-parts overlay replaces face region cleanly with puppet part
            part_dir = td / "puppet" / "parts" / "eyes"
            part_dir.mkdir(parents=True, exist_ok=True)
            eyes_part = np.zeros((3, 10, 4), dtype=np.uint8)
            eyes_part[:, :] = SKIN
            eyes_part[1, 0:3] = INK
            eyes_part[1, 7:10] = INK
            Image.fromarray(eyes_part).save(part_dir / "closed.png")
            rig_p = td / "rig.json"
            rig_p.write_text(json.dumps({
                "canvas": {"w": 24, "h": 32},
                "parts": {"eyes/closed": {"anchor": [7, 11]}},
            }), encoding="utf-8")
            out_fp_dir = td / "clip_fp_out"
            rc_fp = px.main([
                "from-clip",
                str(mp4_p),
                "--ref-start", str(ref_start_p),
                "--scale", "8",
                "--bg", "00ff00",
                "--keys", "2",
                "--face-parts", "eyes=closed",
                "--rig", str(rig_p),
                "--puppet-src", str(td / "puppet"),
                "--out-dir", str(out_fp_dir),
                "--compare-scale", "2",
            ])
            self.assertEqual(rc_fp, 0)
            k0_fp = np.array(Image.open(out_fp_dir / "key-00.png").convert("RGBA"), dtype=np.uint8)
            # Eyes on key-00 MUST now be closed INK line instead of ROSE/AMBER!
            self.assertEqual(tuple(int(v) for v in k0_fp[12, 8]), INK)
            self.assertEqual(tuple(int(v) for v in k0_fp[12, 15]), INK)

            # Also verify steady-lock unit behavior & outline break completion directly
            broken = base.copy()
            broken[5, 5] = SKIN  # deliberate 1px break in dark outer outline
            fixed, b_before, b_after = count_and_complete_outer_outline(broken)
            self.assertGreaterEqual(b_before, 1)
            self.assertEqual(b_after, 0)
            self.assertEqual(tuple(int(v) for v in fixed[5, 5]), INK)

            noisy = base.copy()
            noisy[19:23, 9:15, :3] = np.clip(noisy[19:23, 9:15, :3].astype(np.int16) + 12, 0, 255).astype(np.uint8)
            locked, st = apply_steady_lock(noisy, base, rgb_thresh=26.0)
            self.assertTrue(np.array_equal(locked[19:23, 9:15], base[19:23, 9:15]))
            self.assertGreater(st["locked_pct"], 80.0)

    def test_from_clip_autoscale_12_31x_review_set_6_keys_and_peak_shake(self):
        """
        Verify v2 `from-clip` improvements on a synthetic 12.31x fractional-scale green-screen MP4:
          - Auto-detects ~12.31x scale without passing --scale
          - Supports 6-8 keyframes (--keys 6)
          - Separates ref/ (video ref) and final/ (style-locked editable) & registers clean-review manifest
          - Emits playback `shake` proposal on the peak keyframe in timing.json
        """
        with tempfile.TemporaryDirectory() as tmp:
            td = Path(tmp)
            base = make_synthetic_sprite(24, 32)
            base[26, 7] = INK
            ref_start_p = td / "idle-0.png"
            Image.fromarray(base).save(ref_start_p)

            # Build 6 distinct progressive stages (idle -> step1..4 -> peak -> step3 -> idle)
            stages = []
            for st_i in range(6):
                arr = base.copy()
                arm_h = st_i * 2
                if arm_h > 0:
                    y0 = max(1, 14 - arm_h)
                    arr[y0:16, 3:6] = INK
                    arr[y0 + 1 : 15, 4:5] = WHITE_CLOTH
                    if st_i >= 4:
                        # Closed eyes near peak
                        arr[11:14, 7:10] = SKIN
                        arr[11:14, 14:17] = SKIN
                        arr[12, 7:10] = INK
                        arr[12, 14:17] = INK
                stages.append(arr)

            # Render at fractional 12.31x (mimicking Veo 1080x1920 rescaling!) onto 9:16-like green screen
            true_scale = 12.31
            vw, vh = 396, 560
            green = np.array([0, 255, 0], dtype=np.uint8)
            sw_scaled = int(round(24 * true_scale))
            sh_scaled = int(round(32 * true_scale))
            ox0 = (vw - sw_scaled) // 2
            oy0 = (vh - sh_scaled) // 2

            seq = (
                [stages[0]] * 3
                + [stages[1]] * 3
                + [stages[2]] * 3
                + [stages[3]] * 3
                + [stages[4]] * 3
                + [stages[5]] * 4
                + [stages[2]] * 3
                + [stages[0]] * 2
            )
            frames = []
            for sp_arr in seq:
                canvas = np.broadcast_to(green, (vh, vw, 3)).copy()
                up_rgb = np.array(
                    Image.fromarray(sp_arr[..., :3]).resize((sw_scaled, sh_scaled), Image.NEAREST),
                    dtype=np.uint8,
                )
                up_a = np.array(
                    Image.fromarray(sp_arr[..., 3]).resize((sw_scaled, sh_scaled), Image.NEAREST),
                    dtype=np.uint8,
                ) > 127
                sub = canvas[oy0 : oy0 + sh_scaled, ox0 : ox0 + sw_scaled]
                sub[up_a] = up_rgb[up_a]
                frames.append(canvas)

            mp4_p = td / "veo_12_31x.mp4"
            encode_frames_to_mp4(frames, mp4_p, fps=24.0, crf=18)

            out_dir = td / "clip_auto_out"
            rc = px.main([
                "from-clip",
                str(mp4_p),
                "--ref-start", str(ref_start_p),
                # Intentionally omit --scale to test auto-detection!
                "--bg", "00ff00",
                "--keys", "6",
                "--out-dir", str(out_dir),
                "--compare-scale", "2",
            ])
            self.assertEqual(rc, 0)

            info = json.loads((out_dir / "timing.json").read_text(encoding="utf-8"))
            self.assertEqual(info["scale_mode"], "auto")
            self.assertAlmostEqual(info["scale"], true_scale, delta=0.25)
            self.assertEqual(len(info["keys"]), 6)
            self.assertTrue(info["style_summary"]["all_check_pass"])

            # Verify peak shake proposal is present on exactly the peak frame
            peak_keys = [k for k in info["keys"] if k.get("shake") is not None]
            self.assertEqual(len(peak_keys), 1)
            self.assertEqual(peak_keys[0]["shake"]["amp"], 1)
            self.assertIn(peak_keys[0]["shake"]["axis"], ("x", "y", "xy"))
            self.assertGreater(peak_keys[0]["shake"]["periodMs"], 0)

            # Verify separate ref/ and final/ outputs AND clean-review editor manifest
            for j in range(6):
                self.assertTrue((out_dir / "ref" / f"key-{j:02d}.png").exists())
                self.assertTrue((out_dir / "final" / f"key-{j:02d}.png").exists())
            rev_manifest_p = Path(info["outputs"]["review_manifest"])
            self.assertTrue(rev_manifest_p.exists())
            rm = json.loads(rev_manifest_p.read_text(encoding="utf-8"))
            self.assertEqual(rm["mode"], "clean-review")
            self.assertEqual(len(rm["frames"]), 6)
            for fe in rm["frames"]:
                self.assertTrue((rev_manifest_p.parent / fe["sprite"]).exists())
                self.assertTrue((rev_manifest_p.parent / fe["orig"]).exists())
                self.assertTrue((rev_manifest_p.parent / fe["changed"]).exists())
                self.assertTrue((rev_manifest_p.parent / fe["uncertain"]).exists())


if __name__ == "__main__":
    unittest.main()
