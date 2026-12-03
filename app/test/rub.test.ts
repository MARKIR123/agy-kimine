import { describe, expect, it } from 'vitest';
import { StrokeDetector } from '../src/renderer/stage/rub.js';

describe('StrokeDetector', () => {
  it('triggers on horizontal reversal when prior segment is at least reverseMinPx', () => {
    const detector = new StrokeDetector();
    detector.reset(10, 10);

    expect(detector.move(14, 10)).toBe(false);
    expect(detector.move(13, 10)).toBe(true);
  });

  it('does not trigger on reversal when prior segment is shorter than reverseMinPx', () => {
    const detector = new StrokeDetector();
    detector.reset(10, 10);

    expect(detector.move(12, 10)).toBe(false);
    expect(detector.move(11, 10)).toBe(false);
    expect(detector.move(10, 10)).toBe(false);
    expect(detector.move(11, 10)).toBe(false);
  });

  it('triggers on straight horizontal travel reaching straightPx and resets segment length', () => {
    const detector = new StrokeDetector();
    detector.reset(0, 0);

    expect(detector.move(4, 0)).toBe(false);
    expect(detector.move(8, 0)).toBe(false);
    expect(detector.move(11, 0)).toBe(false);
    expect(detector.move(12, 0)).toBe(true);

    // Segment length cleared after triggering: further small movement or reversal does not immediately trigger
    expect(detector.move(13, 0)).toBe(false);
    expect(detector.move(12, 0)).toBe(false);
    expect(detector.move(23, 0)).toBe(false);
    expect(detector.move(24, 0)).toBe(true);
  });

  it('handles vertical back-and-forth and straight strokes the same as horizontal', () => {
    const detector = new StrokeDetector();
    detector.reset(20, 20);

    // Vertical reversal >= 3 px
    expect(detector.move(20, 24)).toBe(false);
    expect(detector.move(20, 23)).toBe(true);

    // Vertical short segment < 3 px
    detector.reset(20, 20);
    expect(detector.move(20, 22)).toBe(false);
    expect(detector.move(20, 21)).toBe(false);

    // Vertical straight >= 12 px
    detector.reset(20, 20);
    expect(detector.move(20, 26)).toBe(false);
    expect(detector.move(20, 32)).toBe(true);
    expect(detector.move(20, 33)).toBe(false);
  });

  it('clears accumulated direction and distance on reset', () => {
    const detector = new StrokeDetector();
    detector.reset(0, 0);

    expect(detector.move(5, 0)).toBe(false);
    detector.reset(5, 0);
    // Moving left after reset has no prior segment, so no reversal trigger
    expect(detector.move(4, 0)).toBe(false);

    // Accumulated straight distance is also cleared
    detector.reset(0, 0);
    expect(detector.move(10, 0)).toBe(false);
    detector.reset(10, 0);
    expect(detector.move(13, 0)).toBe(false);
  });

  it('ignores sub-0.5px jitter without triggering', () => {
    const detector = new StrokeDetector();
    detector.reset(10, 10);

    for (let i = 0; i < 10; i++) {
      expect(detector.move(10.4, 10.4)).toBe(false);
      expect(detector.move(9.6, 9.6)).toBe(false);
      expect(detector.move(10.4, 9.6)).toBe(false);
      expect(detector.move(9.6, 10.4)).toBe(false);
      expect(detector.move(10, 10)).toBe(false);
    }

    // Jitter after a qualifying segment does not trigger a false reversal
    expect(detector.move(14, 10)).toBe(false);
    expect(detector.move(13.6, 10)).toBe(false);
    expect(detector.move(14.4, 10)).toBe(false);
    expect(detector.move(13.6, 10)).toBe(false);
    expect(detector.move(13, 10)).toBe(true);
  });

  it('respects custom reverseMinPx and straightPx options', () => {
    const detector = new StrokeDetector({ reverseMinPx: 5, straightPx: 20 });
    detector.reset(0, 0);

    expect(detector.move(4, 0)).toBe(false);
    expect(detector.move(3, 0)).toBe(false);

    detector.reset(0, 0);
    expect(detector.move(5, 0)).toBe(false);
    expect(detector.move(4, 0)).toBe(true);

    detector.reset(0, 0);
    expect(detector.move(12, 0)).toBe(false);
    expect(detector.move(19, 0)).toBe(false);
    expect(detector.move(20, 0)).toBe(true);
  });

  it('tracks x and y independently on diagonal movement', () => {
    const detector = new StrokeDetector();
    detector.reset(0, 0);

    expect(detector.move(4, 4)).toBe(false);
    // Reversing both axes triggers once and updates both axes
    expect(detector.move(3, 3)).toBe(true);
    // Continuing in the same diagonal direction does not re-trigger immediately
    expect(detector.move(2, 2)).toBe(false);
  });
});
