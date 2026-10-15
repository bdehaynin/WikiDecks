/**
 * lib/packs3d/spin.ts
 * ---------------------------------------------------------------------------
 * Small drag-to-rotate physics state: grab, drag, release-with-momentum,
 * a settle-back-to-front spring, and a gentle idle sway so the pack never
 * looks dead while the player decides whether to tear it open.
 */

export interface SpinState {
  ry: number;
  rx: number;
  vy: number;
  vx: number;
  dragging: boolean;
}

export function newSpin(): SpinState {
  return { ry: 0, rx: 0, vy: 0, vx: 0, dragging: false };
}

export function grab(state: SpinState): void {
  state.dragging = true;
  state.vy = 0;
  state.vx = 0;
}

const DRAG_SENSITIVITY = 0.35;

export function drag(state: SpinState, dx: number, dy: number, dt: number): void {
  if (dt <= 0) return;
  state.ry += dx * DRAG_SENSITIVITY;
  state.rx = Math.max(-25, Math.min(25, state.rx - dy * DRAG_SENSITIVITY));
  state.vy = (dx * DRAG_SENSITIVITY) / dt;
  state.vx = (-dy * DRAG_SENSITIVITY) / dt;
}

export function release(state: SpinState, _heldFor: number): void {
  state.dragging = false;
}

export function faceFront(state: SpinState): void {
  state.dragging = false;
  state.vy = 0;
  state.vx = 0;
}

/** Advances momentum/spring for one frame; returns true while still settling. */
export function step(state: SpinState, dt: number): boolean {
  if (state.dragging) return true;
  const settling =
    Math.abs(state.ry) > 0.01 ||
    Math.abs(state.rx) > 0.01 ||
    Math.abs(state.vy) > 0.01 ||
    Math.abs(state.vx) > 0.01;
  if (!settling) return false;
  state.ry += state.vy * dt;
  state.rx += state.vx * dt;
  state.vy *= Math.exp(-4 * dt);
  state.vx *= Math.exp(-4 * dt);
  // Spring back toward facing the viewer.
  state.vy += -state.ry * 10 * dt;
  state.vx += -state.rx * 10 * dt;
  state.ry *= Math.exp(-1.5 * dt);
  state.rx *= Math.exp(-1.5 * dt);
  return true;
}

/** Gentle idle bob while nothing else is happening. */
export function sway(time: number): { ry: number; rx: number; y: number } {
  return {
    ry: Math.sin(time * 0.6) * 2.2,
    rx: Math.sin(time * 0.45 + 1.3) * 1.1,
    y: Math.sin(time * 0.8) * 0.01,
  };
}
