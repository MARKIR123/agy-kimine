#!/usr/bin/env python3
"""Unit tests for art/tools/cut_parts.py using synthetic mini-images."""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cut_parts  # noqa: E402


SKIN = (254, 234, 225, 255)
HAIR_LAV = (166, 164, 254, 255)
HAIR_PINK = (247, 178, 251, 255)
INK = (27, 20, 46, 255)
ROSE = (244, 106, 158, 255)
AMBER = (255, 218, 96, 255)
SCLERA = (253, 250, 255, 255)
BLUSH = (250, 180, 183, 255)
EAR_DARK = (58, 52, 108, 255)


def make_synthetic_head(h: int = 32, w: int = 32) -> np.ndarray:
    """Create a synthetic 32x32 pixel-art head with hair bangs, eyes, skin, and ears."""
    img = np.zeros((h, w, 4), dtype=np.uint8)
    # Face skin oval
    img[10:25, 8:24] = SKIN
    # Face dark outline
    img[10:25, 8] = INK
    img[10:25, 23] = INK
    img[24, 8:24] = INK
    # Hair crown & bangs hanging over eyes (rows 6..14)
    img[6:12, 7:25] = HAIR_LAV
    img[12:15, 14:18] = HAIR_LAV   # center bang between eyes
    img[12:14, 9:11] = HAIR_PINK   # pink hair highlight on left bang
    # Default eyes (rows 15..17)
    img[15:18, 10:13] = ROSE
    img[15:18, 19:22] = AMBER
    img[15, 10] = SCLERA
    # Cat ears on top (rows 2..6)
    img[2:6, 9:13] = EAR_DARK
    img[2:6, 19:23] = EAR_DARK
    return img


class TestCutParts(unittest.TestCase):
    def test_is_hair_classification(self):
        colors = np.array([[SKIN, HAIR_LAV, HAIR_PINK, INK, ROSE, AMBER, SCLERA, BLUSH]], dtype=np.uint8)
        mask = cut_parts.is_hair(colors)[0]
        self.assertEqual(mask.tolist(), [False, True, True, False, False, False, False, False])

    def test_is_blush_classification(self):
        colors = np.array([[SKIN, HAIR_LAV, HAIR_PINK, INK, SCLERA, BLUSH]], dtype=np.uint8)
        mask = cut_parts.is_blush_pixel(colors)[0]
        self.assertEqual(mask.tolist(), [False, False, False, False, False, True])

    def test_align_to_base_recovers_known_shift(self):
        base = make_synthetic_head()
        # Shift source by (-2, +1) -> align_to_base should recover (+2, -1)
        shifted_src = cut_parts.shift_canvas(base, 32, 32, -2, 1)
        # Modify interior eyes in shifted_src to prove alignment ignores expression changes
        shifted_src[16:19, 8:11] = INK
        aligned, dx, dy, _ = cut_parts.align_to_base(
            base, shifted_src, align_box=(6, 5, 26, 26), search_range=4
        )
        self.assertEqual((dx, dy), (2, -1))
        # Center bang hair pixel should now match base exactly
        self.assertTrue(np.array_equal(aligned[13, 15], base[13, 15]))

    def test_cut_eyes_masks_hair_and_roundtrips(self):
        base = make_synthetic_head()
        src = base.copy()
        # Draw happy closed eyes (arc) in rows 15..17 on pure skin
        src[15:18, 10:13] = SKIN
        src[15:18, 19:22] = SKIN
        src[16, 10:13] = INK
        src[16, 19:22] = INK

        part, anchor = cut_parts.cut_face_slot(src, base, "eyes", window=(9, 12, 23, 19))
        ax, ay = anchor
        # Center bang pixel (x=15, y=13) MUST be transparent in the cut eyes part
        self.assertEqual(part[13 - ay, 15 - ax, 3], 0)
        # Pink hair highlight (x=9, y=12) MUST also be transparent
        self.assertEqual(part[12 - ay, 9 - ax, 3], 0)
        # Compositing onto base replaces default eyes while keeping bangs intact
        comp = cut_parts.composite_part(base, part, anchor)
        self.assertTrue(np.array_equal(comp[16, 11], INK))
        self.assertTrue(np.array_equal(comp[15, 11], SKIN))
        self.assertTrue(np.array_equal(comp[13, 15], HAIR_LAV))

    def test_cut_mouth_and_blush_isolate_features(self):
        base = make_synthetic_head()
        src = base.copy()
        # Add mouth at rows 20..21, x=14..17
        src[20:22, 14:18] = INK
        # Add blush at cheeks (x=10..12, x=20..22, y=19..20)
        src[19:21, 10:13] = BLUSH
        src[19:21, 20:23] = BLUSH

        mouth, m_anchor = cut_parts.cut_face_slot(src, base, "mouth", window=(13, 19, 19, 23))
        self.assertEqual(m_anchor, (14, 20))
        self.assertEqual(mouth.shape[:2], (2, 4))

        blush, b_anchor = cut_parts.cut_face_slot(
            src, base, "blush", blush_boxes=((9, 18, 14, 22), (19, 18, 23, 22))
        )
        self.assertEqual(b_anchor, (10, 19))
        # Center gap between cheeks should be transparent
        self.assertEqual(blush[0, 5, 3], 0)
        self.assertEqual(blush[0, 0, 3], 255)

    def test_cut_bbox_slot_and_orphan_removal(self):
        base = make_synthetic_head()
        # Add a stray 1px orphan inside ear bbox
        base[1, 15] = INK
        ear_part, anchor = cut_parts.cut_bbox_slot(base, (8, 1, 24, 6), clean_orphans=True)
        # Orphan at (15, 1) must be removed, so top row starts at y=2
        self.assertEqual(anchor, (9, 2))
        self.assertEqual(ear_part.shape[:2], (4, 14))

    def test_cut_eyes_preserves_brows_over_hair(self):
        base = make_synthetic_head()
        src = base.copy()
        # Draw angry brows directly on top of lavender bangs at row 9
        src[9, 10:13] = INK
        src[9, 19:22] = INK
        part, anchor = cut_parts.cut_face_slot(
            src, base, "eyes", window=(9, 8, 23, 19), keep_brows_over_hair=True, brow_y_max=12
        )
        ax, ay = anchor
        self.assertEqual(ay, 9)
        # Brow pixels over hair are kept opaque
        self.assertEqual(part[9 - ay, 11 - ax, 3], 255)
        self.assertTrue(np.array_equal(part[9 - ay, 11 - ax], INK))
        # Surrounding lavender bang pixels remain transparent
        self.assertEqual(part[10 - ay, 11 - ax, 3], 0)

    def test_cut_mouth_preserves_diagonal_strokes(self):
        base = make_synthetic_head()
        src = base.copy()
        # Draw a diagonal '^' pout mouth (pixels at corners only touch diagonally!)
        for (x, y) in [(14, 21), (15, 20), (16, 20), (17, 21)]:
            src[y, x] = INK
        mouth, m_anchor = cut_parts.cut_face_slot(src, base, "mouth", window=(13, 19, 19, 23))
        self.assertEqual(m_anchor, (14, 20))
        self.assertEqual(mouth.shape[:2], (2, 4))
        # Diagonal corner pixels must survive intact with opaque skin backing
        self.assertTrue(np.array_equal(mouth[1, 0], INK))
        self.assertTrue(np.array_equal(mouth[1, 3], INK))


if __name__ == "__main__":
    unittest.main()
