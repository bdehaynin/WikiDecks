import { describe, expect, it } from 'vitest';
import { bottomBarPin } from './visual-viewport-pin';

const phone = { width: 412, height: 800 };

describe('bottomBarPin', () => {
  it('leaves the bar alone when the visual and layout viewports match', () => {
    expect(
      bottomBarPin({
        visual: { width: 412, height: 800, offsetLeft: 0, offsetTop: 0, scale: 1 },
        layout: phone,
      }),
    ).toBeNull();
  });

  it('does not lift the bar above an on-screen keyboard', () => {
    expect(
      bottomBarPin({
        visual: { width: 412, height: 450, offsetLeft: 0, offsetTop: 0, scale: 1 },
        layout: phone,
      }),
    ).toBeNull();
  });

  it('pins the bar to the visible bottom when the page is wider than the phone', () => {
    // A 4px overflow widens the layout viewport to 416 and makes it taller.
    expect(
      bottomBarPin({
        visual: { width: 412, height: 800, offsetLeft: 0, offsetTop: 120, scale: 1 },
        layout: { width: 416, height: 1008 },
      }),
    ).toEqual({ transform: 'translate(0px, -88px) scale(1)', width: '412px' });
  });

  it('keeps the bar at its normal size after a pinch zoom', () => {
    expect(
      bottomBarPin({
        visual: { width: 206, height: 400, offsetLeft: 50, offsetTop: 100, scale: 2 },
        layout: phone,
      }),
    ).toEqual({ transform: 'translate(50px, -300px) scale(0.5)', width: '412px' });
  });
});
