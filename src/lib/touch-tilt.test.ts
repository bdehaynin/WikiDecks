import { describe, expect, it } from 'vitest';
import { MAX_TILT, TILT_HOLD_MS, tiltAngles, touchTiltIntent } from './touch-tilt';

describe('touchTiltIntent', () => {
  it('waits while the finger has barely moved', () => {
    expect(touchTiltIntent(2, 3, 40)).toBe('undecided');
  });

  it('leaves a quick vertical swipe to the page', () => {
    expect(touchTiltIntent(4, -30, 60)).toBe('scroll');
    expect(touchTiltIntent(4, 30, 60)).toBe('scroll');
  });

  it('tilts on a sideways drag', () => {
    expect(touchTiltIntent(-20, 6, 60)).toBe('tilt');
  });

  it('tilts in any direction after a short hold', () => {
    expect(touchTiltIntent(0, 30, TILT_HOLD_MS)).toBe('tilt');
  });
});

describe('tiltAngles', () => {
  const size = (x: number, y: number) => {
    const { rotateX, rotateY } = tiltAngles(x, y);
    return Math.hypot(rotateX, rotateY);
  };

  it('is flat at the centre and leans towards the pointer', () => {
    expect(size(0, 0)).toBe(0);
    expect(tiltAngles(0.5, 0.5).rotateX).toBeLessThan(0);
    expect(tiltAngles(0.5, 0.5).rotateY).toBeGreaterThan(0);
  });

  it('tilts a corner no more than an edge', () => {
    expect(size(1, 0)).toBeCloseTo(MAX_TILT);
    expect(size(1, 1)).toBeCloseTo(MAX_TILT);
  });

  it('grows more slowly near the edge', () => {
    expect(size(1, 0) - size(0.75, 0)).toBeLessThan(size(0.25, 0));
  });
});
