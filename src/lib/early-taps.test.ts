// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { EARLY_TAPS_SCRIPT, TAPPED_ATTRIBUTE } from './early-taps';

let heard: ReturnType<typeof vi.fn<() => void>>;

const tap = (target: Element) =>
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

/** React marks each element it has taken over. */
function takeOver(target: Element) {
  (target as unknown as Record<string, unknown>).__reactProps$x = {};
  target.addEventListener('click', heard);
}

const button = () => document.querySelector('button')!;

beforeEach(() => {
  vi.useFakeTimers();
  heard = vi.fn<() => void>();
  document.body.innerHTML =
    '<button type="button"><span>Open my pack</span></button><a href="#x">Sign in</a><form><button>Send</button></form>';
  (0, eval)(EARLY_TAPS_SCRIPT);
});

afterEach(() => {
  vi.advanceTimersByTime(60_000);
  vi.useRealTimers();
});

it('gives a tap made too early again, once', () => {
  tap(document.querySelector('span')!);
  tap(button());
  expect(button().hasAttribute(TAPPED_ATTRIBUTE)).toBe(true);
  vi.advanceTimersByTime(2_000);
  takeOver(button());
  vi.advanceTimersByTime(200);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(button().hasAttribute(TAPPED_ATTRIBUTE)).toBe(false);
});

it('leaves a tap that React heard alone', () => {
  takeOver(button());
  tap(button());
  vi.advanceTimersByTime(5_000);
  expect(heard).toHaveBeenCalledTimes(1);
});

it('forgets the tap when the visitor taps something else or has waited long', () => {
  tap(button());
  tap(document.querySelector('a')!);
  takeOver(button());
  vi.advanceTimersByTime(5_000);
  expect(heard).not.toHaveBeenCalled();
});

it('forgets the tap after a long wait', () => {
  tap(button());
  vi.advanceTimersByTime(15_000);
  takeOver(button());
  vi.advanceTimersByTime(5_000);
  expect(heard).not.toHaveBeenCalled();
});

it('never sends a form', () => {
  const send = document.querySelector('form button')!;
  tap(send);
  expect(send.hasAttribute(TAPPED_ATTRIBUTE)).toBe(false);
});
