import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  FrameHistory,
  applyStroke,
  computeBaseline,
  computeOnionSkinOffset,
  createPixelBuffer,
  erasePixel,
  extractPalette,
  getPixel,
  paintPixel,
  pickColor,
  regionErase,
  regionRestore,
  restorePixel,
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
