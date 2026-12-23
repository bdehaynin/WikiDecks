// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CardTilt } from './card-tilt';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('follows the pointer in both directions and returns to neutral on leave', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  render(
    <CardTilt>
      <div>Card</div>
    </CardTilt>,
  );
  const target = screen.getByTestId('card-detail-tilt');
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 100,
    height: 100,
  } as DOMRect);
  const face = target.firstElementChild as HTMLElement;
  expect(face.style.transform).toBe('');
  fireEvent.pointerMove(target, { clientX: 0, clientY: 50 });
  expect(face.style.transform).toContain('rotateY(-12deg)');
  fireEvent.pointerMove(target, { clientX: 100, clientY: 50 });
  expect(face.style.transform).toContain('rotateY(12deg)');
  fireEvent.pointerLeave(target);
  expect(face.style.transform).toBe('rotateX(0deg) rotateY(0deg)');
});

it('respects reduced motion', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  render(
    <CardTilt>
      <div>Card</div>
    </CardTilt>,
  );
  const target = screen.getByTestId('card-detail-tilt');
  fireEvent.pointerMove(target, { clientX: 100, clientY: 50 });
  expect((target.firstElementChild as HTMLElement).style.transform).toBe('');
});

/** jsdom has no PointerEvent, so carry the touch fields on a MouseEvent. */
class FakePointerEvent extends MouseEvent {
  pointerType: string;
  isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'mouse';
    this.isPrimary = init.isPrimary ?? true;
  }
}

function renderTouchCard() {
  vi.stubGlobal('PointerEvent', FakePointerEvent);
  render(
    <CardTilt>
      <div>Card</div>
    </CardTilt>,
  );
  const target = screen.getByTestId('card-detail-tilt');
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 100,
    height: 100,
  } as DOMRect);
  return { target, face: target.firstElementChild as HTMLElement };
}

it('tilts where a finger lands, follows it and settles when it lifts', () => {
  const { target, face } = renderTouchCard();
  const touch = { pointerType: 'touch', isPrimary: true };
  fireEvent.pointerDown(target, { ...touch, clientX: 0, clientY: 50 });
  expect(face.style.transform).toContain('rotateY(-12deg)');
  fireEvent.pointerMove(target, { ...touch, clientX: 100, clientY: 50 });
  expect(face.style.transform).toContain('rotateY(12deg)');
  fireEvent.pointerDown(target, { ...touch, isPrimary: false, clientX: 0, clientY: 50 });
  expect(face.style.transform).toContain('rotateY(12deg)');
  fireEvent.pointerUp(target, { ...touch, clientX: 100, clientY: 50 });
  expect(face.style.transform).toBe('rotateX(0deg) rotateY(0deg)');
});

it('settles when the browser takes the touch over to scroll', () => {
  const { target, face } = renderTouchCard();
  fireEvent.pointerDown(target, { pointerType: 'touch', clientX: 0, clientY: 50 });
  fireEvent.pointerCancel(target, { pointerType: 'touch' });
  expect(face.style.transform).toBe('rotateX(0deg) rotateY(0deg)');
});

it('holds the page still for a sideways drag but not for a vertical swipe', () => {
  const { target } = renderTouchCard();
  const at = (clientX: number, clientY: number) => ({ touches: [{ clientX, clientY }] });
  // fireEvent returns false when the event was prevented.
  fireEvent.touchStart(target, at(50, 50));
  expect(fireEvent.touchMove(target, at(80, 52))).toBe(false);
  fireEvent.touchStart(target, at(50, 50));
  expect(fireEvent.touchMove(target, at(52, 20))).toBe(true);
  expect(fireEvent.touchMove(target, at(90, 20))).toBe(true);
});
