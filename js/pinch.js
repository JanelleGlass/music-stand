// A close look at the music (js/close-up.js): the arithmetic of pinching and
// moving it. No DOM, unit tested (tests/pinch.test.mjs).
//
// The view is { s, x, y }: the screen magnified s times (1 to MAX_SCALE),
// then moved x, y px (as CSS's translate(x, y) scale(s), from the top left of
// the screen). Points are px from the top left of the screen as it is
// without the close look; W × H is its size.

export const MAX_SCALE = 4;
export const NONE = Object.freeze({ s: 1, x: 0, y: 0 });
const SNAP = 1.08; // let go at less than this: back to normal

// Kept on the screen: the magnified music always covers it.
export function clampView({ s, x, y }, W, H) {
  s = Math.max(1, Math.min(MAX_SCALE, s));
  return { s, x: Math.min(0, Math.max(W - s * W, x)), y: Math.min(0, Math.max(H - s * H, y)) };
}

// The view while two fingers pinch: start is the view when they came down,
// m0 the point between them then and d0 how far apart they were; m and d
// now. The music that was under m0 stays under the fingers, made d / d0
// times bigger.
export function pinchTo(start, m0, d0, m, d, W, H) {
  const s = Math.max(1, Math.min(MAX_SCALE, start.s * (d0 > 0 ? d / d0 : 1)));
  const cx = (m0.x - start.x) / start.s;
  const cy = (m0.y - start.y) / start.s;
  return clampView({ s, x: m.x - s * cx, y: m.y - s * cy }, W, H);
}

// The view moved by dx, dy px (a finger dragging the music).
export function panBy(v, dx, dy, W, H) {
  return clampView({ s: v.s, x: v.x + dx, y: v.y + dy }, W, H);
}

// The view when the fingers let go: barely magnified is back to normal.
export function settle(v) {
  return v.s < SNAP ? { ...NONE } : v;
}

// The part of the screen (as it is without the close look) that shows: { x,
// y, w, h } px.
export function shownPart(v, W, H) {
  return { x: (0 - v.x) / v.s, y: (0 - v.y) / v.s, w: W / v.s, h: H / v.s };
}

// The overlap of two boxes { x, y, w, h }, or null.
export function overlap(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

// Two touches: the point between them, and how far apart they are.
export function twoFingers(a, b) {
  return { m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, d: Math.hypot(a.x - b.x, a.y - b.y) };
}
