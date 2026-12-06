// Run with: node --test tests/practice-logic.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampBpm, formatTime, timerReset, timerStart, timerPause, timerElapsed, timerShows, tapTempo } from '../js/practice-logic.js';

test('tempo stays between 30 and 240, whole numbers', () => {
  assert.equal(clampBpm(12), 30);
  assert.equal(clampBpm(400), 240);
  assert.equal(clampBpm('96.4'), 96);
  assert.equal(clampBpm('x'), 100);
});

test('times read as m:ss, or h:mm:ss past an hour', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(7999), '0:07');
  assert.equal(formatTime(754000), '12:34');
  assert.equal(formatTime(3723000), '1:02:03');
  assert.equal(formatTime(-5), '0:00');
  assert.equal(formatTime(200, { up: true }), '0:01');
});

test('the stopwatch pauses and carries on', () => {
  let t = timerReset();
  t = timerStart(t, 1000);
  assert.equal(timerElapsed(t, 4000), 3000);
  t = timerPause(t, 4000);
  assert.equal(timerElapsed(t, 99999), 3000);
  t = timerStart(t, 10000);
  t = timerStart(t, 11000); // starting twice changes nothing
  assert.equal(timerElapsed(t, 12000), 5000);
});

test('a countdown shows the time left and says when it is done', () => {
  const t = timerStart(timerReset(), 0);
  assert.deepEqual(timerShows(t, 1500, 60000), { text: '0:59', done: false });
  assert.deepEqual(timerShows(t, 59500, 60000), { text: '0:01', done: false });
  assert.deepEqual(timerShows(t, 60000, 60000), { text: '0:00', done: true });
  assert.deepEqual(timerShows(t, 61000), { text: '1:01', done: false });
});

test('tap tempo: from the recent taps, starting over after a pause', () => {
  assert.equal(tapTempo([0]), null);
  assert.equal(tapTempo([0, 500]), 120);
  assert.equal(tapTempo([0, 600, 1200, 1700, 2300]), 100); // median gap 600
  // A long pause: only the taps after it count.
  assert.equal(tapTempo([0, 1000, 5000, 5500]), 120);
  assert.equal(tapTempo([0, 1000, 5000]), null);
});
