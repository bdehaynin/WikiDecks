import { describe, expect, it } from 'vitest';
import { TILT_HOLD_MS, touchTiltIntent } from './touch-tilt';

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
