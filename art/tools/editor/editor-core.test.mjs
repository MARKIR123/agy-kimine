import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  FrameHistory,
  STANDARD_PALETTE,
  applyStroke,
  clearResidueFromDiff,
  computeBaseline,
  computeCompareLayout,
  computeOnionSkinOffset,
  createPixelBuffer,
  erasePixel,
  extractOpaqueCoords,
  extractPalette,
  fillMissingFromDiff,
  findClosestStandardColor,
  findStandardColor,
  getPixel,
  getStandardPaletteGroups,
  hsvToRgb,
  isDiffRed,
  isDiffYellow,
  isValidHex,
  mapComparePointer,
  normalizeHex,
  paintPixel,
  pickColor,
  pushRecentColor,
  regionErase,
  regionRestore,
  replaceColor,
  restorePixel,
  rgbToHsv,
  setPixel,
} from './editor-core.js';

describe('editor-core pixel operations', () => {
  it('restorePixel copies RGB from ref and enforces binary alpha', () => {
    const sprite = createPixelBuffer(4, 4);
    const ref = createPixelBuffer(4, 4);
    setPixel(ref, 1, 2, [120, 80, 200, 255]);
    setPixel(ref, 2, 2, [50, 60, 70, 200]); // semi-opaque -> snaps to 255
    setPixel(ref, 3, 2, [50, 60, 70, 50]); // mostly transparent -> snaps to 0

    const r1 = restorePixel(sprite, ref, 1, 2);
    assert.deepEqual(r1, { changed: true, count: 1 });
    assert.deepEqual(getPixel(sprite, 1, 2), [120, 80, 200, 255]);

    // Repeating same restore is a no-op
    assert.deepEqual(restorePixel(sprite, ref, 1, 2), { changed: false, count: 0 });

    restorePixel(sprite, ref, 2, 2);
    assert.deepEqual(getPixel(sprite, 2, 2), [50, 60, 70, 255]);

    setPixel(sprite, 3, 2, [10, 20, 30, 255]);
    restorePixel(sprite, ref, 3, 2);
    assert.deepEqual(getPixel(sprite, 3, 2), [0, 0, 0, 0]);

    // Out of bounds
    assert.deepEqual(restorePixel(sprite, ref, -1, 0), { changed: false, count: 0 });
    assert.deepEqual(restorePixel(sprite, ref, 4, 0), { changed: false, count: 0 });
  });

  it('erasePixel clears opaque pixels and is no-op on transparent pixels', () => {
    const sprite = createPixelBuffer(3, 3);
    setPixel(sprite, 1, 1, [255, 10, 20, 255]);

    assert.deepEqual(erasePixel(sprite, 1, 1), { changed: true, count: 1 });
    assert.deepEqual(getPixel(sprite, 1, 1), [0, 0, 0, 0]);
    assert.deepEqual(erasePixel(sprite, 1, 1), { changed: false, count: 0 });
  });

  it('paintPixel and applyStroke interpolate continuously across diagonals', () => {
    const sprite = createPixelBuffer(6, 6);
    const ref = createPixelBuffer(6, 6);
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        setPixel(ref, x, y, [10 * x, 20 * y, 100, 255]);
      }
    }

    assert.deepEqual(paintPixel(sprite, 0, 0, [255, 0, 0, 255]), { changed: true, count: 1 });
    assert.deepEqual(getPixel(sprite, 0, 0), [255, 0, 0, 255]);

    // Diagonal brush stroke from (0,0) to (4,4) -> 5 pixels, 4 new
    const strokeRes = applyStroke(sprite, ref, 'brush', 0, 0, 4, 4, {
      size: 1,
      color: [255, 0, 0, 255],
    });
    assert.equal(strokeRes.changed, true);
    assert.equal(strokeRes.count, 4);
    for (let i = 0; i <= 4; i++) {
      assert.deepEqual(getPixel(sprite, i, i), [255, 0, 0, 255]);
    }

    // 2x2 erase stroke at (1,1)
    const eraseRes = applyStroke(sprite, ref, 'erase', 1, 1, 1, 1, { size: 2 });
    assert.equal(eraseRes.changed, true);
    assert.deepEqual(getPixel(sprite, 1, 1), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 2, 2), [0, 0, 0, 0]);
  });

  it('regionRestore performs 4-connected flood fill on ref within tolerance', () => {
    const sprite = createPixelBuffer(5, 5);
    const ref = createPixelBuffer(5, 5);
    // Fill background with blue
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        setPixel(ref, x, y, [20, 40, 200, 255]);
      }
    }
    // Create a 4-connected purple "ear" region with slight shading variation
    setPixel(ref, 1, 1, [160, 90, 210, 255]);
    setPixel(ref, 2, 1, [165, 92, 208, 255]); // distance ~5.7
    setPixel(ref, 1, 2, [155, 88, 212, 255]); // distance ~5.7
    // Diagonal-only purple pixel at (3,2) should NOT be reached by 4-connected BFS
    setPixel(ref, 3, 2, [160, 90, 210, 255]);

    // Tolerance 0 only restores exact match (1,1)
    const exactRes = regionRestore(sprite, ref, 1, 1, 0);
    assert.equal(exactRes.count, 1);
    assert.deepEqual(getPixel(sprite, 1, 1), [160, 90, 210, 255]);
    assert.deepEqual(getPixel(sprite, 2, 1), [0, 0, 0, 0]);

    // Tolerance 15 restores (2,1) and (1,2) as well, still skips diagonal (3,2) and blue bg
    const tolRes = regionRestore(sprite, ref, 1, 1, 15);
    assert.equal(tolRes.changed, true);
    assert.equal(tolRes.count, 2);
    assert.equal(tolRes.matched, 3);
    assert.deepEqual(getPixel(sprite, 2, 1), [165, 92, 208, 255]);
    assert.deepEqual(getPixel(sprite, 1, 2), [155, 88, 212, 255]);
    assert.deepEqual(getPixel(sprite, 3, 2), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 0, 0), [0, 0, 0, 0]);
  });

  it('regionErase performs 4-connected flood fill on opaque sprite pixels only', () => {
    const sprite = createPixelBuffer(5, 5);
    // Leftover green background island (3 pixels) + character red body + diagonal green speck
    setPixel(sprite, 0, 0, [80, 220, 80, 255]);
    setPixel(sprite, 1, 0, [84, 218, 82, 255]);
    setPixel(sprite, 0, 1, [78, 222, 79, 255]);
    setPixel(sprite, 2, 1, [80, 220, 80, 255]); // diagonal to (1,0)
    setPixel(sprite, 1, 1, [200, 40, 60, 255]); // character body

    // Clicking transparent pixel does nothing
    assert.deepEqual(regionErase(sprite, 4, 4, 30), { changed: false, count: 0 });

    const res = regionErase(sprite, 0, 0, 10);
    assert.deepEqual(res, { changed: true, count: 3 });
    assert.deepEqual(getPixel(sprite, 0, 0), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 1, 0), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 0, 1), [0, 0, 0, 0]);
    // Character body and diagonal-only speck remain intact
    assert.deepEqual(getPixel(sprite, 1, 1), [200, 40, 60, 255]);
    assert.deepEqual(getPixel(sprite, 2, 1), [80, 220, 80, 255]);
  });

  it('pickColor prefers sprite over ref and extractPalette counts opaque colors', () => {
    const sprite = createPixelBuffer(3, 3);
    const ref = createPixelBuffer(3, 3);
    setPixel(ref, 0, 0, [10, 20, 30, 255]);
    setPixel(ref, 1, 1, [40, 50, 60, 255]);
    setPixel(sprite, 1, 1, [255, 255, 0, 255]);
    setPixel(sprite, 2, 2, [255, 255, 0, 255]);
    setPixel(sprite, 2, 1, [16, 32, 48, 255]);

    const fromSprite = pickColor(sprite, ref, 1, 1);
    assert.equal(fromSprite.source, 'sprite');
    assert.equal(fromSprite.hex, '#ffff00');

    const fromRef = pickColor(sprite, ref, 0, 0);
    assert.equal(fromRef.source, 'ref');
    assert.equal(fromRef.hex, '#0a141e');

    assert.equal(pickColor(sprite, ref, 0, 2), null);

    const palette = extractPalette(sprite);
    assert.equal(palette.length, 2);
    assert.equal(palette[0].hex, '#ffff00');
    assert.equal(palette[0].count, 2);
    assert.equal(palette[1].hex, '#102030');
    assert.equal(palette[1].count, 1);
  });

  it('computeBaseline and computeOnionSkinOffset align foot baselines', () => {
    const buf = createPixelBuffer(10, 20);
    assert.equal(computeBaseline(buf), -1);
    setPixel(buf, 5, 17, [255, 255, 255, 255]);
    assert.equal(computeBaseline(buf), 17);

    const off = computeOnionSkinOffset(80, 122, 120, 76, 122, 118);
    assert.deepEqual(off, { dx: 2, dy: 2 });
  });
});

describe('FrameHistory undo/redo', () => {
  it('supports undo, redo, branch truncation, dirty tracking, and per-frame isolation', () => {
    const initial = new Uint8ClampedArray([1, 2, 3, 255]);
    const hA = new FrameHistory(initial, 10);
    const hB = new FrameHistory(new Uint8ClampedArray([9, 9, 9, 255]), 10);

    assert.equal(hA.canUndo(), false);
    assert.equal(hA.canRedo(), false);
    assert.equal(hA.isDirty(), false);

    // Pushing identical data is ignored
    assert.equal(hA.push(new Uint8ClampedArray([1, 2, 3, 255])), false);

    // Step 1 & 2 on frame A
    assert.equal(hA.push(new Uint8ClampedArray([10, 2, 3, 255])), true);
    assert.equal(hA.push(new Uint8ClampedArray([20, 2, 3, 255])), true);
    assert.equal(hA.isDirty(), true);
    assert.equal(hB.isDirty(), false); // frame B unaffected

    // Undo twice -> returns to initial (clean again!)
    assert.deepEqual(Array.from(hA.undo()), [10, 2, 3, 255]);
    assert.equal(hA.isDirty(), true);
    assert.deepEqual(Array.from(hA.undo()), [1, 2, 3, 255]);
    assert.equal(hA.isDirty(), false);
    assert.equal(hA.undo(), null);

    // Redo once, mark saved, then push new branch
    assert.deepEqual(Array.from(hA.redo()), [10, 2, 3, 255]);
    hA.markSaved();
    assert.equal(hA.isDirty(), false);

    assert.equal(hA.push(new Uint8ClampedArray([30, 2, 3, 255])), true);
    assert.equal(hA.canRedo(), false); // old redo branch truncated
    assert.equal(hA.isDirty(), true);

    // Revert to saved restores [10, 2, 3, 255]
    const reverted = hA.revertToSaved();
    assert.deepEqual(Array.from(reverted), [10, 2, 3, 255]);
    assert.equal(hA.isDirty(), false);
    assert.equal(hA.canUndo(), false);
  });
});

describe('diff one-click fill and clear residue', () => {
  it('classifies red and yellow diff markers cleanly and mutually exclusively', () => {
    // Red variants
    assert.equal(isDiffRed(255, 0, 0, 255), true);
    assert.equal(isDiffRed(255, 60, 75, 220), true);
    assert.equal(isDiffRed(200, 40, 40, 160), true);
    assert.equal(isDiffYellow(255, 0, 0, 255), false);
    assert.equal(isDiffYellow(255, 60, 75, 220), false);

    // Yellow variants
    assert.equal(isDiffYellow(255, 255, 0, 255), true);
    assert.equal(isDiffYellow(255, 212, 59, 220), true);
    assert.equal(isDiffYellow(255, 190, 0, 180), true);
    assert.equal(isDiffRed(255, 255, 0, 255), false);
    assert.equal(isDiffRed(255, 212, 59, 220), false);
    assert.equal(isDiffRed(255, 190, 0, 180), false);

    // Neither red nor yellow
    assert.equal(isDiffRed(0, 0, 0, 0), false);
    assert.equal(isDiffYellow(0, 0, 0, 0), false);
    assert.equal(isDiffRed(255, 255, 255, 255), false);
    assert.equal(isDiffYellow(255, 255, 255, 255), false);
    assert.equal(isDiffRed(0, 200, 50, 255), false);
    assert.equal(isDiffYellow(0, 200, 50, 255), false);
  });

  it('fillMissingFromDiff restores all red positions (including orphans), preserves non-red, and undoes in one step', () => {
    const sprite = createPixelBuffer(5, 5);
    const ref = createPixelBuffer(5, 5);
    const diff = createPixelBuffer(5, 5);

    // Existing sprite pixels
    setPixel(sprite, 2, 2, [40, 50, 90, 255]); // body (untouched)
    setPixel(sprite, 4, 4, [120, 214, 152, 255]); // yellow-marked residue (must stay untouched by fill)

    // Ref colors
    setPixel(ref, 0, 0, [160, 120, 220, 255]); // isolated orphan pixel (must be restored and NOT auto-deleted)
    setPixel(ref, 1, 2, [165, 125, 225, 255]); // missing ear pixel
    setPixel(ref, 2, 2, [200, 200, 200, 255]); // different ref color at non-red pos (must NOT overwrite sprite)
    setPixel(ref, 3, 0, [10, 20, 30, 255]); // non-red transparent pos (must stay transparent)
    setPixel(ref, 4, 4, [99, 99, 99, 255]); // yellow diff pos (must NOT be touched by fill)

    // Diff markers
    setPixel(diff, 0, 0, [255, 0, 0, 255]); // pure red
    setPixel(diff, 1, 2, [255, 60, 75, 200]); // soft red
    setPixel(diff, 4, 4, [255, 212, 59, 220]); // yellow

    const history = new FrameHistory(sprite.data, 20);
    const res = fillMissingFromDiff(sprite, ref, diff);
    assert.deepEqual(res, { changed: true, count: 2, matched: 2 });

    // Red positions restored (including isolated pixel at 0,0)
    assert.deepEqual(getPixel(sprite, 0, 0), [160, 120, 220, 255]);
    assert.deepEqual(getPixel(sprite, 1, 2), [165, 125, 225, 255]);

    // Non-red positions unchanged
    assert.deepEqual(getPixel(sprite, 2, 2), [40, 50, 90, 255]);
    assert.deepEqual(getPixel(sprite, 3, 0), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 4, 4), [120, 214, 152, 255]);

    // One push -> single undo reverts ALL restored pixels
    assert.equal(history.push(sprite.data), true);
    assert.equal(history.isDirty(), true);

    const undone = history.undo();
    assert.ok(undone);
    sprite.data.set(undone);
    assert.deepEqual(getPixel(sprite, 0, 0), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 1, 2), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 2, 2), [40, 50, 90, 255]);
    assert.equal(history.isDirty(), false);
  });

  it('clearResidueFromDiff clears all yellow positions, preserves non-yellow, and undoes in one step', () => {
    const sprite = createPixelBuffer(4, 4);
    const diff = createPixelBuffer(4, 4);

    setPixel(sprite, 0, 0, [100, 200, 120, 255]); // yellow residue 1
    setPixel(sprite, 1, 0, [105, 205, 125, 255]); // yellow residue 2
    setPixel(sprite, 2, 2, [40, 30, 60, 255]); // character pixel (no diff)
    setPixel(sprite, 3, 3, [150, 100, 220, 255]); // red-marked pos (must stay untouched)

    setPixel(diff, 0, 0, [255, 255, 0, 255]); // pure yellow
    setPixel(diff, 1, 0, [255, 212, 59, 200]); // warm yellow
    setPixel(diff, 2, 0, [255, 255, 0, 255]); // yellow over already-transparent sprite pixel
    setPixel(diff, 3, 3, [255, 50, 50, 220]); // red

    const history = new FrameHistory(sprite.data, 20);
    const res = clearResidueFromDiff(sprite, diff);
    assert.deepEqual(res, { changed: true, count: 2, matched: 3 });

    // Yellow positions cleared
    assert.deepEqual(getPixel(sprite, 0, 0), [0, 0, 0, 0]);
    assert.deepEqual(getPixel(sprite, 1, 0), [0, 0, 0, 0]);

    // Non-yellow positions preserved
    assert.deepEqual(getPixel(sprite, 2, 2), [40, 30, 60, 255]);
    assert.deepEqual(getPixel(sprite, 3, 3), [150, 100, 220, 255]);

    // Single undo reverts all cleared pixels
    assert.equal(history.push(sprite.data), true);
    assert.equal(history.isDirty(), true);

    const undone = history.undo();
    assert.ok(undone);
    sprite.data.set(undone);
    assert.deepEqual(getPixel(sprite, 0, 0), [100, 200, 120, 255]);
    assert.deepEqual(getPixel(sprite, 1, 0), [105, 205, 125, 255]);
    assert.deepEqual(getPixel(sprite, 2, 2), [40, 30, 60, 255]);
    assert.equal(history.isDirty(), false);
  });
});

describe('standard palette, hex/HSV validation, color replace, and compare coordinates', () => {
  it('STANDARD_PALETTE contains all 39 unique idle-0 colors grouped with usage text', () => {
    assert.equal(STANDARD_PALETTE.length, 39);
    const uniqueHex = new Set(STANDARD_PALETTE.map((c) => c.hex));
    assert.equal(uniqueHex.size, 39);
    const groups = getStandardPaletteGroups();
    assert.equal(groups.length, 9);
    assert.equal(findStandardColor('#FDFAFF').group, '白色衣物与眼白');
    assert.equal(findStandardColor('#123456'), null);
  });

  it('validates and normalizes hex colors and round-trips HSV <-> RGB', () => {
    assert.equal(normalizeHex('#ABC'), '#aabbcc');
    assert.equal(normalizeHex('  FDFAFF '), '#fdfaff');
    assert.equal(normalizeHex('#12345'), null);
    assert.equal(normalizeHex('xyz123'), null);
    assert.equal(isValidHex('#1b142e'), true);
    assert.equal(isValidHex('not-hex'), false);

    const hsv = rgbToHsv(244, 106, 158);
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    assert.ok(Math.abs(rgb[0] - 244) <= 3);
    assert.ok(Math.abs(rgb[1] - 106) <= 3);
    assert.ok(Math.abs(rgb[2] - 158) <= 3);
  });

  it('finds closest standard color for off-palette colors and manages recent list (max 8)', () => {
    const exact = findClosestStandardColor('#fdfaff');
    assert.equal(exact.exact, true);
    assert.equal(exact.distance, 0);
    assert.equal(exact.entry.hex, '#fdfaff');

    const nearWhite = findClosestStandardColor('#fcf8fd');
    assert.equal(nearWhite.exact, false);
    assert.equal(nearWhite.entry.hex, '#fdfaff');
    assert.ok(nearWhite.distance > 0 && nearWhite.distance < 10);

    let recent = [];
    for (let i = 0; i < 10; i++) {
      recent = pushRecentColor(recent, `#00000${i}`, 8);
    }
    assert.equal(recent.length, 8);
    assert.equal(recent[0], '#000009');
    recent = pushRecentColor(recent, '#000005', 8);
    assert.equal(recent[0], '#000005');
    assert.equal(recent.length, 8);
  });

  it('replaceColor replaces matching pixels across full frame or region and supports single undo', () => {
    const sprite = createPixelBuffer(4, 4);
    setPixel(sprite, 0, 0, [254, 234, 225, 255]); // #feeae1 inside region
    setPixel(sprite, 1, 1, [254, 234, 225, 255]); // #feeae1 inside region
    setPixel(sprite, 3, 3, [254, 234, 225, 255]); // #feeae1 outside region
    setPixel(sprite, 0, 1, [27, 20, 46, 255]); // #1b142e unrelated

    const history = new FrameHistory(sprite.data, 10);

    // Replace only inside region [0..2, 0..2)
    const rReg = replaceColor(sprite, '#feeae1', '#fdfaff', {
      region: { x0: 0, y0: 0, x1: 2, y1: 2 },
    });
    assert.deepEqual(rReg, { changed: true, count: 2 });
    assert.deepEqual(getPixel(sprite, 0, 0), [253, 250, 255, 255]);
    assert.deepEqual(getPixel(sprite, 1, 1), [253, 250, 255, 255]);
    assert.deepEqual(getPixel(sprite, 3, 3), [254, 234, 225, 255]); // untouched
    assert.deepEqual(getPixel(sprite, 0, 1), [27, 20, 46, 255]); // untouched

    // Full frame replace catches remaining (3,3)
    const rFull = replaceColor(sprite, '#feeae1', '#e8e0f6');
    assert.deepEqual(rFull, { changed: true, count: 1 });
    assert.deepEqual(getPixel(sprite, 3, 3), [232, 224, 246, 255]);

    history.push(sprite.data);
    const undone = history.undo();
    sprite.data.set(undone);
    assert.deepEqual(getPixel(sprite, 0, 0), [254, 234, 225, 255]);
    assert.deepEqual(getPixel(sprite, 3, 3), [254, 234, 225, 255]);
  });

  it('compare layout and pointer mapping synchronize left and right panes to identical pixel coords', () => {
    const layout = computeCompareLayout(812, 526, 40, 50, { gap: 12, headerH: 26 });
    assert.equal(layout.leftPane.w, 400);
    assert.equal(layout.rightPane.x, 412);
    const { zoom, panX, panY } = layout.fit;

    // Pick pixel (10, 15) center in left pane and right pane -> both must map to (10, 15)
    const leftLocalX = layout.leftPane.x + panX + 10 * zoom + zoom / 2;
    const leftLocalY = layout.leftPane.y + panY + 15 * zoom + zoom / 2;
    const rightLocalX = layout.rightPane.x + panX + 10 * zoom + zoom / 2;
    const rightLocalY = layout.rightPane.y + panY + 15 * zoom + zoom / 2;

    assert.deepEqual(
      mapComparePointer(leftLocalX, leftLocalY, 812, 526, panX, panY, zoom, 40, 50, {
        gap: 12,
        headerH: 26,
      }),
      { side: 'left', x: 10, y: 15 }
    );
    assert.deepEqual(
      mapComparePointer(rightLocalX, rightLocalY, 812, 526, panX, panY, zoom, 40, 50, {
        gap: 12,
        headerH: 26,
      }),
      { side: 'right', x: 10, y: 15 }
    );

    // Divider gap returns null
    assert.equal(
      mapComparePointer(405, leftLocalY, 812, 526, panX, panY, zoom, 40, 50, {
        gap: 12,
        headerH: 26,
      }),
      null
    );

    // extractOpaqueCoords extracts marked overlay points
    const overlay = createPixelBuffer(4, 4);
    setPixel(overlay, 1, 2, [0, 224, 255, 255]);
    setPixel(overlay, 3, 0, [255, 145, 36, 255]);
    assert.deepEqual(extractOpaqueCoords(overlay), [
      { x: 3, y: 0 },
      { x: 1, y: 2 },
    ]);
  });
});
