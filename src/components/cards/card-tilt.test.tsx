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
  expect(face.style.transform).toContain('rotateY(-7deg)');
  fireEvent.pointerMove(target, { clientX: 100, clientY: 50 });
  expect(face.style.transform).toContain('rotateY(7deg)');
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
