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
                zones_path=None,
                preview_path=preview,
                zones_preview_path=None,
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

    def test_tagged_variants_and_timing_json_overrides(self) -> None:
        """pack_all recognizes <anim>@<tag>-<n>.png, skips missing tagged variants, and applies timing.json."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "source"
            big_dir = src / "big"
            mini_dir = src / "mini"
            out = tmp_path / "neon"
            big_dir.mkdir(parents=True)
            mini_dir.mkdir(parents=True)

            # Base frames
            make_rect_sprite((20, 24), (5, 4, 15, 24)).save(big_dir / "idle-0.png")
            make_rect_sprite((20, 24), (5, 5, 15, 24)).save(big_dir / "idle-1.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24)).save(big_dir / "cheer-0.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24)).save(big_dir / "shocked-0.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24)).save(big_dir / "sulk-0.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24)).save(big_dir / "wave_oh-0.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24)).save(big_dir / "cry-0.png")
            make_rect_sprite((20, 22), (5, 3, 15, 19)).save(big_dir / "dragged-0.png")

            # Tagged variants (zone + numeric hiss)
            make_rect_sprite((20, 24), (5, 4, 15, 24), (255, 180, 220, 255)).save(big_dir / "pet_enjoy@head-0.png")
            make_rect_sprite((20, 24), (5, 5, 15, 24), (255, 180, 220, 255)).save(big_dir / "pet_enjoy@head-1.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24), (255, 80, 100, 255)).save(big_dir / "hiss@1-0.png")
            make_rect_sprite((20, 24), (4, 3, 16, 24), (255, 80, 100, 255)).save(big_dir / "hiss@1-1.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24), (255, 80, 100, 255)).save(big_dir / "hiss@1-2.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24), (255, 100, 60, 255)).save(big_dir / "hiss@2-0.png")
            make_rect_sprite((20, 24), (5, 4, 15, 24), (255, 100, 60, 255)).save(big_dir / "hiss@2-1.png")

            # Mini minimal base frames
            make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / "idle-0.png")
            make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / "work-0.png")
            make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / "shocked-0.png")

            # Optional timing.json overriding per-frame durations
            (big_dir / "timing.json").write_text(
                json.dumps(
                    {
                        "hiss@1": [150, 220, 380],
                        "pet_enjoy@head": [280, 320],
                    }
                ),
                encoding="utf-8",
            )

            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                zones_path=None,
                preview_path=None,
                zones_preview_path=None,
            )

            big = json.loads((out / "big.json").read_text(encoding="utf-8"))
            # Present tagged variants are packed with timing.json overrides & inherited loop/next
            self.assertEqual(big["anims"]["pet_enjoy@head"]["frames"], ["pet_enjoy@head_0", "pet_enjoy@head_1"])
            self.assertEqual(big["anims"]["pet_enjoy@head"]["ms"], [280, 320])
            self.assertTrue(big["anims"]["pet_enjoy@head"]["loop"])

            self.assertEqual(big["anims"]["hiss@1"]["frames"], ["hiss@1_0", "hiss@1_1", "hiss@1_2"])
            self.assertEqual(big["anims"]["hiss@1"]["ms"], [150, 220, 380])
            self.assertFalse(big["anims"]["hiss@1"]["loop"])
            self.assertEqual(big["anims"]["hiss@1"]["next"], "sulk")

            self.assertEqual(big["anims"]["hiss@2"]["frames"], ["hiss@2_0", "hiss@2_1"])
            self.assertEqual(big["anims"]["hiss@2"]["ms"], 180)  # default inherited from hiss

            # Missing tagged variants are NOT synthesized via fallbacks
            self.assertNotIn("pet_enjoy@face", big["anims"])
            self.assertNotIn("pet_enjoy@smug", big["anims"])
            # Base untagged pet_enjoy still falls back to cheer
            self.assertEqual(big["anims"]["pet_enjoy"]["frames"], ["cheer_0"])

    def test_pet_zones_coordinate_offset_and_review_preview(self) -> None:
        """petZones from pet-zones.json are shifted by idle's offset into atlas nativeSize."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "source"
            big_dir = src / "big"
            mini_dir = src / "mini"
            out = tmp_path / "neon"
            zones_file = tmp_path / "pet-zones.json"
            zones_preview = tmp_path / "review-zones.png"
            big_dir.mkdir(parents=True)
            mini_dir.mkdir(parents=True)

            # idle: 20x20, body at x=[6,14) (cx=9.5), y=[4,20) (bottom=19)
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "idle-0.png")
            # wave_oh extends 4px higher AND 5px wider to the left of idle's left edge -> forces shift_x > 0 & shift_y > 0!
            # wave_oh: 30x26, centered around x=15 (so aligned to idle cx=9.5, dx=-5..-6), rect x=[2,28), y=[0,26)
            make_rect_sprite((30, 26), (2, 0, 28, 26), (200, 120, 240, 255)).save(big_dir / "wave_oh-0.png")
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "cheer-0.png")
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "shocked-0.png")
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "sulk-0.png")
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "cry-0.png")
            make_rect_sprite((20, 20), (6, 4, 14, 18)).save(big_dir / "dragged-0.png")

            make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / "idle-0.png")
            make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / "work-0.png")
            make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / "shocked-0.png")

            # Define head zone on idle-0.png covering top of idle rect (x=6, y=4, w=8, h=6)
            zones_file.write_text(
                json.dumps(
                    {
                        "big": [
                            {"zone": "head_m", "x": 6, "y": 4, "w": 8, "h": 6},
                            {"zone": "tail", "x": 12, "y": 14, "w": 4, "h": 4},
                        ]
                    }
                ),
                encoding="utf-8",
            )

            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                zones_path=zones_file,
                preview_path=None,
                zones_preview_path=zones_preview,
                preview_scale=2,
            )

            big = json.loads((out / "big.json").read_text(encoding="utf-8"))
            idle_f = big["frames"]["idle_0"]
            # idle_0's bbox in idle-0.png started at (6, 4), so idle_0.ox == 6 + idle_shift_x, idle_0.oy == 4 + idle_shift_y
            self.assertIn("petZones", big)
            head_z = big["petZones"][0]
            tail_z = big["petZones"][1]
            # Head zone must align exactly with idle_0's placed top-left (ox, oy)!
            self.assertEqual(head_z["zone"], "head_m")
            self.assertEqual(head_z["x"], idle_f["ox"])
            self.assertEqual(head_z["y"], idle_f["oy"])
            self.assertEqual(head_z["w"], 8)
            self.assertEqual(head_z["h"], 6)
            # Tail zone shifted by identical offset (+6, +10 from head top-left)
            self.assertEqual(tail_z["x"], idle_f["ox"] + 6)
            self.assertEqual(tail_z["y"], idle_f["oy"] + 10)

            self.assertTrue(zones_preview.is_file())
            with Image.open(zones_preview) as zimg:
                self.assertGreater(zimg.width, 0)
                self.assertGreater(zimg.height, 0)

    def test_puppet_packing_anchor_shift_and_missing_input_omission(self) -> None:
        """pack_all merges puppet rig/anims, shifts anchors by idle offset, and omits puppet if any input is missing."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "source"
            big_dir = src / "big"
            mini_dir = src / "mini"
            puppet_base = src / "puppet" / "base"
            puppet_parts = src / "puppet" / "parts"
            puppet_json = tmp_path / "puppet_json"
            out = tmp_path / "neon"

            for d in (big_dir, mini_dir, puppet_base, puppet_parts / "eyes", puppet_parts / "ears", puppet_parts / "tail", puppet_json):
                d.mkdir(parents=True)

            # idle 20x20 (body x=[6,14), y=[4,20)); wave_oh extends left/top to force non-zero idle_shift_x/y!
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "idle-0.png")
            make_rect_sprite((20, 20), (6, 5, 14, 20)).save(big_dir / "idle-1.png")
            make_rect_sprite((30, 26), (2, 0, 28, 26), (200, 120, 240, 255)).save(big_dir / "wave_oh-0.png")
            for a in ("cheer", "shocked", "sulk", "cry"):
                make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / f"{a}-0.png")
            make_rect_sprite((20, 20), (6, 4, 14, 18)).save(big_dir / "dragged-0.png")

            for a in ("idle", "work", "shocked"):
                make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / f"{a}-0.png")

            # Puppet base frames + parts
            make_rect_sprite((20, 20), (6, 4, 14, 20), (160, 110, 230, 255)).save(puppet_base / "idle-0.png")
            make_rect_sprite((20, 20), (6, 5, 14, 20), (160, 110, 230, 255)).save(puppet_base / "idle-1.png")
            make_rect_sprite((6, 4), (0, 0, 6, 4), (255, 220, 90, 255)).save(puppet_parts / "eyes" / "happy.png")
            make_rect_sprite((8, 4), (0, 0, 8, 4), (210, 130, 255, 255)).save(puppet_parts / "ears" / "up.png")
            make_rect_sprite((5, 5), (0, 0, 5, 5), (180, 90, 220, 255)).save(puppet_parts / "tail" / "rest.png")

            rig = {
                "canvas": {"w": 20, "h": 20},
                "base": {"idle": {"frames": ["idle-0", "idle-1"], "ms": 650, "headOffset": [[0, 0], [0, 1]]}},
                "layers": ["tail", "base", "ears", "eyes", "mouth", "blush", "fx"],
                "headSlots": ["ears", "eyes", "mouth", "blush"],
                "parts": {
                    "eyes/happy": {"anchor": [7, 8]},
                    "ears/up": {"anchor": [6, 3]},
                    "tail/rest": {"anchor": [13, 14]},
                },
                "defaults": {"eyes": None, "mouth": None, "blush": None, "ears": "up", "tail": "rest", "fx": None},
            }
            anims = {
                "pet_enjoy@head": {
                    "base": "idle",
                    "loop": True,
                    "durationMs": 600,
                    "keys": [{"t": 0, "eyes": "happy"}],
                }
            }
            (puppet_json / "rig.json").write_text(json.dumps(rig), encoding="utf-8")
            (puppet_json / "anims.json").write_text(json.dumps(anims), encoding="utf-8")

            # 1) All inputs present -> puppet field merged, frames packed, anchors shifted by idle offset
            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                zones_path=None,
                puppet_json_dir=puppet_json,
                preview_path=None,
                zones_preview_path=None,
            )
            big = json.loads((out / "big.json").read_text(encoding="utf-8"))
            self.assertIn("puppet", big)
            self.assertIn("base/idle-0", big["frames"])
            self.assertIn("base/idle-1", big["frames"])
            self.assertIn("part/eyes/happy", big["frames"])
            self.assertIn("part/ears/up", big["frames"])
            self.assertIn("part/tail/rest", big["frames"])

            # Verify anchor shift matches idle_0 placement offset (idle-0 bbox started at (6, 4))
            idle_shift_x = big["frames"]["idle_0"]["ox"] - 6
            idle_shift_y = big["frames"]["idle_0"]["oy"] - 4
            self.assertGreater(idle_shift_x, 0)
            self.assertGreater(idle_shift_y, 0)
            self.assertEqual(
                big["puppet"]["rig"]["parts"]["eyes/happy"]["anchor"],
                [7 + idle_shift_x, 8 + idle_shift_y],
            )
            self.assertEqual(
                big["puppet"]["rig"]["parts"]["tail/rest"]["anchor"],
                [13 + idle_shift_x, 14 + idle_shift_y],
            )
            self.assertEqual(big["puppet"]["anims"], anims)

            # 2) Missing anims.json -> omits puppet field completely
            (puppet_json / "anims.json").unlink()
            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                zones_path=None,
                puppet_json_dir=puppet_json,
                preview_path=None,
                zones_preview_path=None,
            )
            big_no_anims = json.loads((out / "big.json").read_text(encoding="utf-8"))
            self.assertNotIn("puppet", big_no_anims)
            self.assertNotIn("base/idle-0", big_no_anims["frames"])

            # 3) Missing base frame PNG -> omits puppet field completely
            (puppet_json / "anims.json").write_text(json.dumps(anims), encoding="utf-8")
            (puppet_base / "idle-1.png").unlink()
            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                zones_path=None,
                puppet_json_dir=puppet_json,
                preview_path=None,
                zones_preview_path=None,
            )
            big_no_base = json.loads((out / "big.json").read_text(encoding="utf-8"))
            self.assertNotIn("puppet", big_no_base)

    def test_oversize_base_frame_anchor(self) -> None:
        """Oversize 120x140 base frame with anchor.json aligns feet to idle and sets rig.pad."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "source"
            big_dir = src / "big"
            mini_dir = src / "mini"
            puppet_base = src / "puppet" / "base"
            puppet_parts = src / "puppet" / "parts"
            puppet_json = tmp_path / "puppet_json"
            out = tmp_path / "neon"

            for d in (big_dir, mini_dir, puppet_base, puppet_parts / "eyes", puppet_json):
                d.mkdir(parents=True)

            # Standard 87x130 idle: body x=[20, 67) (mean_x = 43.0), y=[1, 130) (ground = 129)
            make_rect_sprite((87, 130), (20, 1, 67, 130)).save(big_dir / "idle-0.png")
            make_rect_sprite((87, 130), (20, 2, 67, 130)).save(big_dir / "idle-1.png")
            for a in ("wave_oh", "cheer", "shocked", "sulk", "cry"):
                make_rect_sprite((87, 130), (20, 0, 67, 130)).save(big_dir / f"{a}-0.png")
            make_rect_sprite((87, 130), (20, 1, 67, 126)).save(big_dir / "dragged-0.png")

            for a in ("idle", "work", "shocked"):
                make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / f"{a}-0.png")

            # Puppet base frames: idle (87x130) + oversize pose (120x140) with foot anchor
            make_rect_sprite((87, 130), (20, 1, 67, 130), (160, 110, 230, 255)).save(
                puppet_base / "idle-0.png"
            )
            make_rect_sprite((87, 130), (20, 2, 67, 130), (160, 110, 230, 255)).save(
                puppet_base / "idle-1.png"
            )
            # Oversize 120x140 frame: opaque rect x=[4, 116), y=[2, 138), foot anchor at (70, 135)
            make_rect_sprite((120, 140), (4, 2, 116, 138), (220, 140, 250, 255)).save(
                puppet_base / "lean_l-0.png"
            )
            (puppet_base / "lean_l-0.anchor.json").write_text(
                json.dumps({"x": 70, "y": 135}),
                encoding="utf-8",
            )
            make_rect_sprite((6, 4), (0, 0, 6, 4), (255, 220, 90, 255)).save(
                puppet_parts / "eyes" / "happy.png"
            )

            rig = {
                "canvas": {"w": 87, "h": 130},
                "base": {
                    "idle": {"frames": ["idle-0", "idle-1"], "ms": 650, "headOffset": [[0, 0], [0, 1]]},
                    "lean_l": {"frames": ["lean_l-0"], "ms": 650, "headOffset": [[0, 0]]},
                },
                "layers": ["base", "eyes"],
                "headSlots": ["eyes"],
                "parts": {"eyes/happy": {"anchor": [31, 44]}},
                "defaults": {"eyes": None},
            }
            anims = {
                "rub_head_l_0": {
                    "base": "lean_l",
                    "loop": True,
                    "durationMs": 650,
                    "keys": [{"t": 0}],
                }
            }
            (puppet_json / "rig.json").write_text(json.dumps(rig), encoding="utf-8")
            (puppet_json / "anims.json").write_text(json.dumps(anims), encoding="utf-8")

            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                zones_path=None,
                puppet_json_dir=puppet_json,
                preview_path=None,
                zones_preview_path=None,
            )

            big = json.loads((out / "big.json").read_text(encoding="utf-8"))
            ns = big["nativeSize"]
            baseline = big["baseline"]
            idle_f = big["frames"]["idle_0"]
            lean_f = big["frames"]["base/lean_l-0"]

            # nativeSize stays anchored to regular sprites (47x130), not inflated by 120x140 pose
            self.assertEqual(ns, {"w": 47, "h": 130})
            self.assertEqual(baseline, 129)

            # idle_0 bbox started at (20, 1) -> idle_shift_x = idle_f["ox"] - 20 = -20
            idle_shift_x = idle_f["ox"] - 20
            # Anchor (70, 135) inside lean_l-0 (bbox starts at (4, 2)) must align with idle foot center & baseline
            self.assertEqual(lean_f["ox"] + (70 - 4), 43 + idle_shift_x)
            self.assertEqual(lean_f["oy"] + (135 - 2), baseline)
            self.assertLess(lean_f["ox"], 0)
            self.assertLess(lean_f["oy"], 0)

            # rig.pad covers full overhang on all four sides
            pad = big["puppet"]["rig"]["pad"]
            self.assertEqual(pad["l"], max(0, -lean_f["ox"]))
            self.assertEqual(pad["t"], max(0, -lean_f["oy"]))
            self.assertEqual(pad["r"], max(0, lean_f["ox"] + lean_f["w"] - ns["w"]))
            self.assertEqual(pad["b"], max(0, lean_f["oy"] + lean_f["h"] - ns["h"]))
            self.assertGreater(pad["l"], 0)
            self.assertGreater(pad["t"], 0)
            self.assertGreater(pad["r"], 0)
            self.assertGreater(pad["b"], 0)

    def test_regions_generated_for_every_base_frame(self) -> None:
        """make_regions generates <frame>.regions.png for every base PNG and skips auxiliary PNGs."""
        import make_regions  # noqa: E402

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            base_dir = tmp_path / "base"
            base_dir.mkdir()

            # Three base frames of different sizes (standard, wide with anchor, compact)
            make_rect_sprite((87, 130), (20, 10, 67, 129), (166, 164, 254, 255)).save(
                base_dir / "idle-0.png"
            )
            make_rect_sprite((116, 130), (30, 12, 95, 125), (166, 164, 254, 255)).save(
                base_dir / "fall_0.png"
            )
            (base_dir / "fall_0.anchor.json").write_text(
                json.dumps({"x": 65, "y": 129}), encoding="utf-8"
            )
            make_rect_sprite((84, 94), (10, 4, 74, 92), (254, 234, 225, 255)).save(
                base_dir / "land_0.png"
            )

            # Auxiliary depth PNG must NOT be treated as a base frame
            make_rect_sprite((87, 130), (20, 10, 67, 129), (128, 128, 128, 255)).save(
                base_dir / "idle-0.depth.png"
            )

            result = make_regions.generate_all_regions(base_dir=base_dir, out_dir=base_dir)
            self.assertEqual(sorted(result["generated"]), ["fall_0", "idle-0", "land_0"])
            self.assertEqual(result["skipped_manual"], [])

            for frame_name, expected_size in (
                ("idle-0", (87, 130)),
                ("fall_0", (116, 130)),
                ("land_0", (84, 94)),
            ):
                reg_path = base_dir / f"{frame_name}.regions.png"
                self.assertTrue(reg_path.is_file(), f"missing {reg_path.name}")
                with Image.open(reg_path) as rim:
                    self.assertEqual(rim.size, expected_size)
                    self.assertEqual(rim.mode, "RGBA")

            # Must not create nested .depth.regions.png
            self.assertFalse((base_dir / "idle-0.depth.regions.png").exists())

    def test_manual_region_override_kept(self) -> None:
        """Existing <frame>.regions.png marked as manual override is preserved by make_regions."""
        import make_regions  # noqa: E402
        from PIL import PngImagePlugin

        with tempfile.TemporaryDirectory() as tmp:
            base_dir = Path(tmp) / "base"
            base_dir.mkdir()

            make_rect_sprite((20, 20), (4, 4, 16, 16), (254, 234, 225, 255)).save(
                base_dir / "pose_a.png"
            )
            make_rect_sprite((20, 20), (4, 4, 16, 16), (254, 234, 225, 255)).save(
                base_dir / "pose_b.png"
            )
            make_rect_sprite((20, 20), (4, 4, 16, 16), (254, 234, 225, 255)).save(
                base_dir / "pose_c.png"
            )

            # pose_a: marked manual via PNG text metadata (painted entirely tail color)
            manual_tail = make_rect_sprite((20, 20), (4, 4, 16, 16), (255, 175, 55, 255))
            meta = PngImagePlugin.PngInfo()
            meta.add_text("regions_source", "manual")
            manual_tail.save(base_dir / "pose_a.regions.png", pnginfo=meta)

            # pose_b: marked manual via sidecar .regions.manual file (painted entirely ahoge color)
            manual_ahoge = make_rect_sprite((20, 20), (4, 4, 16, 16), (80, 240, 150, 255))
            manual_ahoge.save(base_dir / "pose_b.regions.png")
            (base_dir / "pose_b.regions.manual").write_text("hand-edited\n", encoding="utf-8")

            result = make_regions.generate_all_regions(base_dir=base_dir, out_dir=base_dir)
            self.assertEqual(sorted(result["skipped_manual"]), ["pose_a", "pose_b"])
            self.assertEqual(result["generated"], ["pose_c"])

            # Manual pixels remain intact
            with Image.open(base_dir / "pose_a.regions.png") as im_a:
                self.assertEqual(im_a.getpixel((10, 10)), (255, 175, 55, 255))
            with Image.open(base_dir / "pose_b.regions.png") as im_b:
                self.assertEqual(im_b.getpixel((10, 10)), (80, 240, 150, 255))
            # Auto pose_c was generated
            self.assertTrue((base_dir / "pose_c.regions.png").is_file())

    def test_pack_includes_regions(self) -> None:
        """pack_all crops base .regions.png identically to base frames and writes big.json regions."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            src = tmp_path / "source"
            big_dir = src / "big"
            mini_dir = src / "mini"
            puppet_base = src / "puppet" / "base"
            puppet_parts = src / "puppet" / "parts"
            puppet_json = tmp_path / "puppet_json"
            out = tmp_path / "neon"

            for d in (big_dir, mini_dir, puppet_base, puppet_parts / "eyes", puppet_json):
                d.mkdir(parents=True)

            # Standard big/mini sprites; wave_oh extends left/top to test non-zero shift_x/shift_y
            make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / "idle-0.png")
            make_rect_sprite((30, 26), (2, 0, 28, 26), (200, 120, 240, 255)).save(
                big_dir / "wave_oh-0.png"
            )
            for a in ("cheer", "shocked", "sulk", "cry"):
                make_rect_sprite((20, 20), (6, 4, 14, 20)).save(big_dir / f"{a}-0.png")
            make_rect_sprite((20, 20), (6, 4, 14, 18)).save(big_dir / "dragged-0.png")

            for a in ("idle", "work", "shocked"):
                make_rect_sprite((10, 14), (2, 2, 8, 13)).save(mini_dir / f"{a}-0.png")

            # Two puppet base frames: idle-0 HAS regions.png, nod-0 does NOT
            make_rect_sprite((20, 20), (6, 4, 14, 20), (160, 110, 230, 255)).save(
                puppet_base / "idle-0.png"
            )
            make_rect_sprite((20, 20), (6, 5, 14, 20), (160, 110, 230, 255)).save(
                puppet_base / "nod-0.png"
            )

            # Region image for idle-0: left half of bbox (x=6..9) = hair_l, right half (x=10..13) = body, top row (y=4) = ahoge
            reg_img = Image.new("RGBA", (20, 20), (0, 0, 0, 0))
            rpx = reg_img.load()
            for y in range(4, 20):
                for x in range(6, 14):
                    if y == 4:
                        rpx[x, y] = (80, 240, 150, 255)  # ahoge (5)
                    elif x < 10:
                        rpx[x, y] = (80, 165, 255, 255)  # hair_l (2)
                    else:
                        rpx[x, y] = (110, 118, 138, 255)  # body (1)
            reg_img.save(puppet_base / "idle-0.regions.png")

            make_rect_sprite((6, 4), (0, 0, 6, 4), (255, 220, 90, 255)).save(
                puppet_parts / "eyes" / "happy.png"
            )

            rig = {
                "canvas": {"w": 20, "h": 20},
                "base": {
                    "idle": {"frames": ["idle-0"], "ms": 650, "headOffset": [[0, 0]]},
                    "nod": {"frames": ["nod-0"], "ms": 650, "headOffset": [[0, 0]]},
                },
                "layers": ["base", "eyes"],
                "headSlots": ["eyes"],
                "parts": {"eyes/happy": {"anchor": [7, 8]}},
                "defaults": {"eyes": None},
            }
            anims = {
                "idle": {"base": "idle", "loop": True, "durationMs": 650, "keys": [{"t": 0}]},
                "nod": {"base": "nod", "loop": True, "durationMs": 650, "keys": [{"t": 0}]},
            }
            (puppet_json / "rig.json").write_text(json.dumps(rig), encoding="utf-8")
            (puppet_json / "anims.json").write_text(json.dumps(anims), encoding="utf-8")

            pack.pack_all(
                source_dir=src,
                out_dir=out,
                fallbacks_path=pack.DEFAULT_FALLBACKS_PATH,
                zones_path=None,
                puppet_json_dir=puppet_json,
                preview_path=None,
                zones_preview_path=None,
            )

            big = json.loads((out / "big.json").read_text(encoding="utf-8"))
            self.assertIn("regions", big)
            self.assertIn("base/idle-0", big["regions"])
            self.assertNotIn("base/nod-0", big["regions"])

            base_f = big["frames"]["base/idle-0"]
            reg_entry = big["regions"]["base/idle-0"]
            # Cropped size and offset match the base frame identically
            self.assertEqual(reg_entry["w"], base_f["w"])
            self.assertEqual(reg_entry["h"], base_f["h"])
            self.assertEqual(reg_entry["ox"], base_f["ox"])
            self.assertEqual(reg_entry["oy"], base_f["oy"])

            decoded = pack.decode_region_rle(reg_entry["rle"])
            self.assertEqual(len(decoded), reg_entry["w"] * reg_entry["h"])
            # Row 0 is all ahoge (5); row 1 has 4 hair_l (2) + 4 body (1)
            self.assertEqual(decoded[:8], [5] * 8)
            self.assertEqual(decoded[8:16], [2, 2, 2, 2, 1, 1, 1, 1])


if __name__ == "__main__":
    unittest.main()
