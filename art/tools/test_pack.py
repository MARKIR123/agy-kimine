#!/usr/bin/env python3
"""Unit tests for art/tools/pack.py using synthetic small sprites (no art/source dependency)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Tuple

from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import pack  # noqa: E402


def make_rect_sprite(
    canvas_size: Tuple[int, int],
    rect: Tuple[int, int, int, int],
    color: Tuple[int, int, int, int] = (140, 80, 220, 255),
) -> Image.Image:
    """Create a binary-alpha RGBA image with a solid opaque rectangle [x0, x1) x [y0, y1)."""
    im = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    px = im.load()
    x0, y0, x1, y1 = rect
    for y in range(y0, y1):
        for x in range(x0, x1):
            px[x, y] = color
    return im


def count_opaque_colors(im: Image.Image) -> int:
    rgba = im.convert("RGBA")
    px = rgba.load()
    colors = set()
    for y in range(rgba.height):
        for x in range(rgba.width):
            r, g, b, a = px[x, y]
            if a == 255:
                colors.add((r, g, b))
    return len(colors)


class TestPack(unittest.TestCase):
    def test_standing_baseline_center_and_intra_anim_offset(self) -> None:
        """Standing anims align feet to baseline and body center to idle while keeping intra-anim hops."""
        with tempfile.TemporaryDirectory() as tmp:
            big_dir = Path(tmp) / "big"
            big_dir.mkdir()

            # idle: 20x20 canvas, rect x=[6,14) (center=9.5), y=[4,20) (bottom=19)
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "idle-0.png")
            # idle-1: breathe 1px lower top, same bottom=19
            make_rect_sprite((20, 20), (6, 5, 14, 20)).save(big_dir / "idle-1.png")

            # wave_oh: 26x26 canvas, body shifted right x=[14,22) (center=17.5), frame 0 bottom=25, frame 1 hops up 2px (bottom=23)
            make_rect_sprite((26, 26), (14, 8, 22, 26), (200, 100, 180, 255)).save(
                big_dir / "wave_oh-0.png"
            )
            make_rect_sprite((26, 26), (14, 6, 22, 24), (200, 100, 180, 255)).save(
                big_dir / "wave_oh-1.png"
            )

            # Minimal fallbacks pointing all other anims to idle
            fallbacks = {a: "idle" for a in pack.BIG_CAT_ANIMS if a not in ("idle", "wave_oh")}

            sheet, atlas, _summary = pack.pack_role("big", big_dir, fallbacks)
            baseline = atlas["baseline"]
            frames = atlas["frames"]

            # Both idle_0 and wave_oh_0 feet sit exactly on baseline
            self.assertEqual(frames["idle_0"]["oy"] + frames["idle_0"]["h"] - 1, baseline)
            self.assertEqual(frames["idle_1"]["oy"] + frames["idle_1"]["h"] - 1, baseline)
            self.assertEqual(frames["wave_oh_0"]["oy"] + frames["wave_oh_0"]["h"] - 1, baseline)

            # wave_oh_1 preserves its exact 2px hop above wave_oh_0
            self.assertEqual(
                frames["wave_oh_1"]["oy"] + frames["wave_oh_1"]["h"] - 1,
                baseline - 2,
            )
            self.assertEqual(frames["wave_oh_0"]["oy"] - frames["wave_oh_1"]["oy"], 2)

            # wave_oh_0 horizontally aligned to idle_0's center (same width 8 -> same ox!)
            self.assertEqual(frames["wave_oh_0"]["ox"], frames["idle_0"]["ox"])
            self.assertEqual(frames["wave_oh_1"]["ox"], frames["wave_oh_0"]["ox"])

            # Every packed frame rect fits inside sheet PNG
            for name, f in frames.items():
                self.assertGreaterEqual(f["x"], 0, name)
                self.assertGreaterEqual(f["y"], 0, name)
                self.assertLessEqual(f["x"] + f["w"], sheet.width, name)
                self.assertLessEqual(f["y"] + f["h"], sheet.height, name)

    def test_dragged_preserves_lift_and_synthesizes_bob_frame(self) -> None:
        """Single-frame dragged keeps canvas hover lift and emits 2 frames sharing one rect with +1px oy."""
        with tempfile.TemporaryDirectory() as tmp:
            big_dir = Path(tmp) / "big"
            big_dir.mkdir()

            # idle: 20x20, feet at y=19 (bottom_pad=0)
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "idle-0.png")
            make_rect_sprite((20, 20), (6, 5, 14, 20)).save(big_dir / "idle-1.png")

            # dragged: 22x18 canvas, opaque bottom at y=13 -> lift above canvas bottom (17) is 4px
            make_rect_sprite((22, 18), (7, 2, 15, 14), (240, 120, 160, 255)).save(
                big_dir / "dragged-0.png"
            )

            fallbacks = {a: "idle" for a in pack.BIG_CAT_ANIMS if a not in ("idle", "dragged")}
            _sheet, atlas, summary = pack.pack_role("big", big_dir, fallbacks)

            frames = atlas["frames"]
            baseline = atlas["baseline"]
            d0 = frames["dragged_0"]
            d1 = frames["dragged_1"]

            # Shared packed rect in atlas PNG, oy shifted by +1px
            self.assertEqual((d0["x"], d0["y"], d0["w"], d0["h"]), (d1["x"], d1["y"], d1["w"], d1["h"]))
            self.assertEqual(d1["ox"], d0["ox"])
            self.assertEqual(d1["oy"], d0["oy"] + 1)

            # Preserves exact 4px hover lift above baseline
            self.assertEqual(d0["oy"] + d0["h"] - 1, baseline - 4)
            self.assertEqual(atlas["anims"]["dragged"]["frames"], ["dragged_0", "dragged_1"])
            self.assertEqual(atlas["anims"]["dragged"]["ms"], 140)
            # Only 3 unique crops (idle_0, idle_1, dragged_0), 4 frame entries
            self.assertEqual(summary["uniqueCrops"], 3)
            self.assertEqual(summary["frameEntries"], 4)

            # When a real dragged-1.png is added later, pack_role uses both real frames
            make_rect_sprite((22, 18), (7, 3, 15, 15), (240, 120, 160, 255)).save(
                big_dir / "dragged-1.png"
            )
            _sheet2, atlas2, summary2 = pack.pack_role("big", big_dir, fallbacks)
            self.assertEqual(summary2["uniqueCrops"], 4)
            self.assertNotEqual(
                (atlas2["frames"]["dragged_0"]["x"], atlas2["frames"]["dragged_0"]["y"]),
                (atlas2["frames"]["dragged_1"]["x"], atlas2["frames"]["dragged_1"]["y"]),
            )

    def test_color_reduction_merges_rarest_to_nearest_without_mutating_source(self) -> None:
        """Frames exceeding 48 colors merge rarest colors into nearest RGB in output only."""
        im = Image.new("RGBA", (20, 20), (0, 0, 0, 0))
        px = im.load()

        # 48 frequent base colors (each 4 pixels)
        for i in range(48):
            c = (i * 5, (i * 7) % 255, (i * 11) % 255, 255)
            row = (i // 5) * 2
            col = (i % 5) * 2
            px[col, row] = c
            px[col + 1, row] = c
            px[col, row + 1] = c
            px[col + 1, row + 1] = c

        # 3 rare 1-pixel outlier colors close to color #0 = (0, 0, 0)
        px[15, 0] = (1, 1, 1, 255)
        px[16, 0] = (2, 1, 0, 255)
        px[17, 0] = (0, 2, 1, 255)

        self.assertEqual(count_opaque_colors(im), 51)
        reduced, orig_n, new_n = pack.reduce_frame_colors(im, max_colors=48)
        self.assertEqual(orig_n, 51)
        self.assertEqual(new_n, 48)
        self.assertEqual(count_opaque_colors(reduced), 48)
        # Rare pixels merged into nearest color (0, 0, 0, 255)
        self.assertEqual(reduced.getpixel((15, 0)), (0, 0, 0, 255))
        self.assertEqual(reduced.getpixel((16, 0)), (0, 0, 0, 255))
        self.assertEqual(reduced.getpixel((17, 0)), (0, 0, 0, 255))
        # Input image untouched
        self.assertEqual(count_opaque_colors(im), 51)
        self.assertEqual(im.getpixel((15, 0)), (1, 1, 1, 255))

    def test_fallbacks_and_auto_override_when_real_frames_arrive(self) -> None:
        """Missing poses use pack-fallbacks.json and switch automatically once real frames exist."""
        with tempfile.TemporaryDirectory() as tmp:
            big_dir = Path(tmp) / "big"
            big_dir.mkdir()
            for name in ("idle-0.png", "idle-1.png", "cheer-0.png", "shocked-0.png", "sulk-0.png", "wave_oh-0.png", "cry-0.png", "dragged-0.png"):
                make_rect_sprite((16, 20), (4, 4, 12, 20)).save(big_dir / name)

            # Ignored files & subdirs must not interfere
            make_rect_sprite((16, 20), (1, 1, 10, 10)).save(big_dir / "compare-idle.png")
            (big_dir / "idle.gif").write_bytes(b"GIF89a")
            backup_dir = big_dir / "_backup"
            backup_dir.mkdir()
            make_rect_sprite((16, 20), (1, 1, 10, 10)).save(backup_dir / "hiss-0.png")

            fallbacks = pack.load_fallbacks(pack.DEFAULT_FALLBACKS_PATH)["big"]
            _sheet, atlas, summary = pack.pack_role("big", big_dir, fallbacks)

            for anim in pack.BIG_CAT_ANIMS:
                self.assertIn(anim, atlas["anims"])
            self.assertEqual(summary["usedFallbacks"]["hiss"], "shocked")
            self.assertEqual(atlas["anims"]["hiss"]["frames"], ["shocked_0"])
            self.assertEqual(atlas["anims"]["hiss"]["loop"], False)
            self.assertEqual(atlas["anims"]["hiss"]["next"], "sulk")
            self.assertEqual(atlas["anims"]["idle"]["ms"], 650)

            # Now drop real hiss frames -> pack_role automatically uses real frames
            make_rect_sprite((16, 20), (3, 3, 13, 20), (255, 60, 100, 255)).save(big_dir / "hiss-0.png")
            make_rect_sprite((16, 20), (3, 2, 13, 20), (255, 60, 100, 255)).save(big_dir / "hiss-1.png")

            _sheet2, atlas2, summary2 = pack.pack_role("big", big_dir, fallbacks)
            self.assertNotIn("hiss", summary2["usedFallbacks"])
            self.assertEqual(atlas2["anims"]["hiss"]["frames"], ["hiss_0", "hiss_1"])

    def test_pack_all_generates_sheets_json_and_preview(self) -> None:
        """End-to-end pack_all writes big/mini PNG+JSON and preview PNG."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "source"
            out = tmp_path / "neon"
            preview = tmp_path / "review-a6.png"
            (src / "big").mkdir(parents=True)
            (src / "mini").mkdir(parents=True)

            for anim in ("idle", "cheer", "shocked", "sulk", "wave_oh", "cry"):
                make_rect_sprite((16, 24), (3, 4, 13, 24)).save(src / "big" / f"{anim}-0.png")
                make_rect_sprite((16, 24), (3, 5, 13, 24)).save(src / "big" / f"{anim}-1.png")
            make_rect_sprite((16, 22), (3, 3, 13, 19)).save(src / "big" / "dragged-0.png")

            for anim in ("idle", "work", "shocked"):
                make_rect_sprite((10, 14), (2, 2, 8, 13)).save(src / "mini" / f"{anim}-0.png")
                make_rect_sprite((10, 14), (2, 3, 8, 13)).save(src / "mini" / f"{anim}-1.png")

            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                preview_path=preview,
                preview_scale=2,
            )

            for role in ("big", "mini"):
                self.assertTrue((out / f"{role}.png").is_file())
                self.assertTrue((out / f"{role}.json").is_file())
                data = json.loads((out / f"{role}.json").read_text(encoding="utf-8"))
                self.assertEqual(data["image"], f"{role}.png")
                for anim in pack.ROLE_ANIMS[role]:
                    self.assertIn(anim, data["anims"])
            self.assertTrue(preview.is_file())
            with Image.open(preview) as pimg:
                self.assertGreater(pimg.width, 0)
                self.assertGreater(pimg.height, 0)


if __name__ == "__main__":
    unittest.main()
