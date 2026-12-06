// The timer and metronome: a small panel over the music, opened from the
// score's top bar. While the panel is closed and either is running, a chip in
// the corner shows the time and the beat; tap it to open the panel again.
//
// The clicks are made with Web Audio and scheduled a little ahead of time,
// so they stay steady while pages draw and wink control runs.

import { $, toast } from './ui.js';
import { BPM_MIN, BPM_MAX, clampBpm, timerReset, timerStart, timerPause, timerShows, tapTempo } from './practice-logic.js';

const STORE_KEY = 'ms-practice';
const LOOKAHEAD_S = 0.12; // schedule clicks this far ahead
const TICK_MS = 25;

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    return { bpm: clampBpm(p.bpm ?? 100), beats: Math.min(12, Math.max(1, p.beats | 0 || 4)), limitMin: Math.max(0, p.limitMin | 0) };
  } catch {
    return { bpm: 100, beats: 4, limitMin: 0 };
  }
}

export function initPracticeUi() {
  const prefs = loadPrefs();
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(prefs)); } catch { /* full or private */ } };

  const panel = $('#practice');
  const mini = $('#pr-mini');
  const btn = $('#v-practice');
  const els = {
    time: $('#pr-time'), go: $('#pr-go'), reset: $('#pr-reset'), limit: $('#pr-limit'),
    bpm: $('#pr-bpm'), range: $('#pr-bpm-range'), slower: $('#pr-slower'), faster: $('#pr-faster'),
    beats: $('#pr-beats'), dots: $('#pr-dots'), play: $('#pr-play'), tap: $('#pr-tap'),
    miniTime: $('#pr-mini-time'), miniBeat: $('#pr-mini-beat'),
  };

  // ---------- Timer ----------

  let timer = timerReset();
  let timerFrame = 0;
  let chimed = false;
  const timerRunning = () => timer.startedAt != null;
  const limitMs = () => prefs.limitMin * 60000;

  function drawTimer() {
    const shows = timerShows(timer, performance.now(), limitMs());
    els.time.textContent = shows.text;
    els.miniTime.textContent = shows.text;
    els.time.classList.toggle('done', shows.done);
    mini.classList.toggle('done', shows.done);
    if (shows.done && timerRunning() && !chimed) {
      chimed = true;
      timer = timerPause(timer, performance.now());
      chime();
      toast('Time’s up', 4000);
      updateTimerButtons();
    }
  }

  function timerLoop() {
    drawTimer();
    timerFrame = timerRunning() ? setTimeout(timerLoop, 250) : 0;
  }

  function updateTimerButtons() {
    els.go.textContent = timerRunning() ? 'Pause' : (timer.carried ? 'Resume' : 'Start');
    els.go.classList.toggle('primary', !timerRunning());
    updateMini();
  }

  els.go.addEventListener('click', () => {
    const now = performance.now();
    if (timerRunning()) timer = timerPause(timer, now);
    else {
      // A finished countdown starts over.
      if (timerShows(timer, now, limitMs()).done) { timer = timerReset(); chimed = false; }
      timer = timerStart(timer, now);
      audio(); // ready for the chime (Safari needs a tap to allow sound)
    }
    clearTimeout(timerFrame);
    timerLoop();
    updateTimerButtons();
  });
  els.reset.addEventListener('click', () => {
    timer = timerReset();
    chimed = false;
    clearTimeout(timerFrame);
    timerFrame = 0;
    drawTimer();
    updateTimerButtons();
  });
  els.limit.value = String(prefs.limitMin);
  if (els.limit.value !== String(prefs.limitMin)) { prefs.limitMin = 0; els.limit.value = '0'; }
  els.limit.addEventListener('change', () => {
    prefs.limitMin = parseInt(els.limit.value, 10) || 0;
    save();
    chimed = false;
    drawTimer();
  });

  // ---------- Metronome ----------

  let ctx = null;
  let playing = false;
  let nextAt = 0; // audio time of the next click
  let beat = 0; // which beat of the bar comes next
  let tick = 0;
  let taps = [];
  const flashes = new Set();

  function audio() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    return ctx;
  }

  // iPadOS: while the metronome plays, play even in silent mode. Set back
  // afterwards so other apps' sound isn't held up by Music Stand.
  function audioSession(type) {
    try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older Safari */ }
  }

  function click(at, accent) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = accent ? 1760 : 1180;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.045);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.06);
  }

  function chime() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime + 0.05;
    [0, 0.25, 0.5].forEach((d, i) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = i === 2 ? 1320 : 880;
      gain.gain.setValueAtTime(0.0001, t + d);
      gain.gain.exponentialRampToValueAtTime(0.4, t + d + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.35);
      osc.connect(gain).connect(c.destination);
      osc.start(t + d);
      osc.stop(t + d + 0.4);
    });
  }

  function schedule() {
    // Back from the background (timers were held up): carry on from now
    // instead of playing the missed clicks all at once.
    if (nextAt < ctx.currentTime - 0.05) nextAt = ctx.currentTime + 0.05;
    while (nextAt < ctx.currentTime + LOOKAHEAD_S) {
      const which = beat;
      click(nextAt, prefs.beats > 1 && which === 0);
      // Show the beat when it sounds.
      const id = setTimeout(() => { flashes.delete(id); showBeat(which); }, Math.max(0, (nextAt - ctx.currentTime) * 1000));
      flashes.add(id);
      nextAt += 60 / prefs.bpm;
      beat = (beat + 1) % prefs.beats;
    }
  }

  function startMetronome() {
    audioSession('playback');
    const c = audio();
    if (!c) { toast('This browser can’t play the metronome.'); return; }
    playing = true;
    beat = 0;
    nextAt = c.currentTime + 0.08;
    schedule();
    tick = setInterval(schedule, TICK_MS);
    updateMetronomeButtons();
  }

  function stopMetronome() {
    if (!playing) return;
    playing = false;
    clearInterval(tick);
    for (const id of flashes) clearTimeout(id);
    flashes.clear();
    showBeat(-1);
    audioSession('auto');
    updateMetronomeButtons();
  }

  function showBeat(which) {
    [...els.dots.children].forEach((d, i) => d.classList.toggle('on', i === which));
    els.miniBeat.classList.remove('on', 'accent');
    if (which < 0) return;
    void els.miniBeat.offsetWidth; // restart the blink
    els.miniBeat.classList.add('on');
    if (which === 0 && prefs.beats > 1) els.miniBeat.classList.add('accent');
  }

  function drawDots() {
    els.dots.innerHTML = '';
    for (let i = 0; i < prefs.beats; i++) {
      const d = document.createElement('i');
      if (i === 0 && prefs.beats > 1) d.className = 'first';
      els.dots.append(d);
    }
  }

  function setBpm(n) {
    prefs.bpm = clampBpm(n);
    els.bpm.textContent = String(prefs.bpm);
    els.range.value = String(prefs.bpm);
    save();
  }

  function updateMetronomeButtons() {
    els.play.textContent = playing ? 'Stop' : 'Start';
    els.play.classList.toggle('primary', !playing);
    updateMini();
  }

  els.range.min = String(BPM_MIN);
  els.range.max = String(BPM_MAX);
  setBpm(prefs.bpm);
  els.range.addEventListener('input', () => setBpm(els.range.value));
  els.slower.addEventListener('click', () => setBpm(prefs.bpm - 1));
  els.faster.addEventListener('click', () => setBpm(prefs.bpm + 1));
  els.beats.value = String(prefs.beats);
  drawDots();
  els.beats.addEventListener('change', () => {
    prefs.beats = parseInt(els.beats.value, 10) || 4;
    beat = 0;
    save();
    drawDots();
  });
  els.play.addEventListener('click', () => (playing ? stopMetronome() : startMetronome()));
  els.tap.addEventListener('click', () => {
    const now = performance.now();
    taps = [...taps.filter((t) => now - t < 16000), now];
    const bpm = tapTempo(taps);
    if (bpm) setBpm(bpm);
  });

  // ---------- Panel and corner chip ----------

  function updateMini() {
    const on = timerRunning() || timer.carried > 0 || playing;
    mini.hidden = !on || !panel.hidden;
    els.miniTime.hidden = !(timerRunning() || timer.carried > 0);
    els.miniBeat.hidden = !playing;
    btn.classList.toggle('active', timerRunning() || playing);
  }

  function open() {
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    drawTimer();
    updateMini();
  }
  function close() {
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    updateMini();
  }

  btn.addEventListener('click', () => (panel.hidden ? open() : close()));
  $('#pr-close').addEventListener('click', close);
  mini.addEventListener('click', open);

  updateTimerButtons();
  updateMetronomeButtons();
  drawTimer();

  return {
    open,
    close,
    get isOpen() { return !panel.hidden; },
    // Leaving the score: the metronome stops; the timer keeps counting.
    leave() { stopMetronome(); close(); },
  };
}
