// The timer's and metronome's arithmetic, kept apart from the page so it can
// be tested (tests/practice-logic.test.mjs).

export const BPM_MIN = 30;
export const BPM_MAX = 240;

export function clampBpm(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return 100;
  return Math.min(BPM_MAX, Math.max(BPM_MIN, v));
}

// 0:07, 12:34, 1:02:03. Rounds up, so a countdown shows 0:01 until it's done.
export function formatTime(ms, { up = false } = {}) {
  const total = Math.max(0, up ? Math.ceil(ms / 1000) : Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// A stopwatch that can be paused: `carried` is the time counted before the
// last start, `startedAt` the start (null while paused).
export const timerReset = () => ({ carried: 0, startedAt: null });
export const timerElapsed = (t, now) => t.carried + (t.startedAt == null ? 0 : now - t.startedAt);
export const timerStart = (t, now) => (t.startedAt == null ? { ...t, startedAt: now } : t);
export const timerPause = (t, now) => (t.startedAt == null ? t : { carried: timerElapsed(t, now), startedAt: null });

// What the timer shows: counting up, or (with a countdown of `limitMs`) the
// time left. `done` once a countdown has run out.
export function timerShows(t, now, limitMs = 0) {
  const elapsed = timerElapsed(t, now);
  if (!limitMs) return { text: formatTime(elapsed), done: false };
  const left = limitMs - elapsed;
  return { text: formatTime(left, { up: true }), done: left <= 0 };
}

// Tap tempo: the tempo of the taps so far (times in ms), from the taps since
// the last pause of more than two seconds, at most the last eight. Null until
// there are two.
export function tapTempo(times) {
  let from = times.length - 1;
  while (from > 0 && times[from] - times[from - 1] <= 2000 && times.length - from < 8) from--;
  const taps = times.slice(from);
  if (taps.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < taps.length; i++) gaps.push(taps[i] - taps[i - 1]);
  gaps.sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  const gap = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  return clampBpm(60000 / gap);
}
