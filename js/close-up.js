// A close look at the music, in both ways of reading: pinch with two fingers
// to magnify what's on the screen (up to 4 times) around the fingers, and
// move it with them. While it's magnified, a finger moves it (two, writing
// with a finger, as one finger writes), swipes don't turn pages, and taps
// still do. Pinching back, or any page turn or jump, puts it back to normal.
// Once the fingers stop, the part showing is drawn again sharp for the
// magnification. The arithmetic is in js/pinch.js.
//
// It's a CSS transform of the scroller, so the music keeps its layout and
// its place: writing, typed notes and tap areas find their spot from the
// page's box on the screen, which the transform moves with them.
//
// But not the markings themselves. Safari draws each page's markings (and
// its typed notes and tap areas) as a picture of the whole page, made again
// at the magnified size: at 4 times, over 200 MB each, and one more for each
// stroke being written, which soon froze the app. So while magnified those
// hide, and the markings of the pages showing are drawn on one sheet over
// the music, the size of the screen at any magnification (typed notes as a
// copy to read). The stroke being written goes there too (js/ink.js asks
// liveLayer). The tap areas, which colour the print under them, go on a
// second sheet like it, blended with the music. The Text tool puts it back
// to normal.
import { NONE, pinchTo, panBy, settle, shownPart, overlap, twoFingers } from './pinch.js';
import { PAGE_W, makeLayers, liveLayer, drawAll, removeStrokeEl, placeLayer } from './ink-draw.js';
import { getSettings } from './data.js';

const DECIDE = 0.08; // writing with a finger: fingers spreading or closing this much (a share) pinch, rather than scroll
const SHARP_MS = 180; // after the fingers stop, the part showing is drawn sharp
const EASE_MS = 200; // going back to normal from a pinch
const MAX_DPR = 2;

export class CloseUp {
  constructor(viewer) {
    this.viewer = viewer;
    this.sc = viewer.scroller;
    this.v = { ...NONE };
    this.pinch = null; // two fingers: { ids, start, m0, d0, decided }
    this.pan = null; // a finger moving the magnified music: { id, x, y }
    this.multiAt = 0; // when two fingers were last on the music (a pinch isn't a tap)
    this.parts = []; // the sharp drawings: [{ c }]
    this.sharpTimer = 0;
    this.sharpGen = 0;
    this.easeTimer = 0;
    this.sharpFor = ''; // the view the sharp drawings are for
    // The sheet the markings show on while magnified: page index → { box, at, layers }.
    this.sheet = document.createElement('div');
    this.sheet.className = 'closeup-sheet';
    this.sheet.setAttribute('aria-hidden', 'true');
    viewer.scroller.after(this.sheet);
    // And the tap areas, under it.
    this.linkSheet = document.createElement('div');
    this.linkSheet.className = 'closeup-links';
    this.linkSheet.setAttribute('aria-hidden', 'true');
    viewer.scroller.after(this.linkSheet);
    this.onSheet = new Map();
    // The Text tool edits the notes themselves, which hide while magnified.
    viewer.ink.addEventListener('state', () => { if (viewer.ink.texting) this.reset(); });
    const sc = this.sc;
    sc.addEventListener('touchstart', (e) => this.#start(e), { passive: false });
    sc.addEventListener('touchmove', (e) => this.#move(e), { passive: false });
    sc.addEventListener('touchend', (e) => this.#end(e));
    sc.addEventListener('touchcancel', (e) => this.#end(e));
    // Safari's own pinch would zoom the whole app.
    for (const type of ['gesturestart', 'gesturechange']) sc.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }

  // Magnified.
  get active() {
    return this.v.s > 1;
  }

  // Magnified, or two fingers pinching: a finger moving isn't a swipe.
  get holds() {
    return this.active || !!(this.pinch && this.pinch.decided);
  }

  // Back to normal: a page turns, the music jumps, the score closes. eased:
  // shrinking back smoothly (a pinch let go barely magnified).
  reset(eased = false) {
    this.pinch = null;
    this.pan = null;
    clearTimeout(this.sharpTimer);
    this.sharpGen++;
    if (!this.active && !this.parts.length) return;
    clearTimeout(this.easeTimer);
    this.sc.classList.toggle('close-up-easing', eased);
    if (eased) this.easeTimer = setTimeout(() => this.sc.classList.remove('close-up-easing'), EASE_MS + 50);
    this.#set({ ...NONE });
    this.#dropParts();
  }

  // The screen as it is without the close look: its top left (client px)
  // and size. (A transform doesn't change offsets.)
  #box() {
    const r = this.viewer.root.getBoundingClientRect();
    return { left: r.left + this.sc.offsetLeft, top: r.top + this.sc.offsetTop, W: this.sc.offsetWidth, H: this.sc.offsetHeight };
  }

  #fingers(e) {
    return [...e.touches].filter((t) => t.touchType !== 'stylus');
  }

  #at(t, b) {
    return { x: t.clientX - b.left, y: t.clientY - b.top };
  }

  // Not now: nothing open, tap areas being drawn, the Text tool, or the
  // Pencil writing (a hand resting on the glass doesn't move the music).
  #blocked() {
    const v = this.viewer;
    return !v.pages.length || v.inputBlocked || v.ink.texting || v.ink.penDown || !!(v.ink.active && v.ink.active.pointerType === 'pen');
  }

  #start(e) {
    const fingers = this.#fingers(e);
    if (!fingers.length || this.#blocked()) return;
    if (fingers.length >= 2) {
      this.multiAt = performance.now();
      if (!this.pinch) {
        const b = this.#box();
        const { m, d } = twoFingers(this.#at(fingers[0], b), this.#at(fingers[1], b));
        // Writing with a finger, two fingers also scroll (or turn a page):
        // it's a pinch once they spread or close, or straight away while
        // magnified, where they move the music.
        const decided = !this.viewer.ink.takesFingers || this.active;
        this.pinch = { ids: [fingers[0].identifier, fingers[1].identifier], start: { ...this.v }, m0: m, d0: d, decided };
        this.pan = null;
        if (decided) this.#begin();
      }
      // The browser's own two-finger scrolling stays out of it.
      if (this.pinch.decided && e.cancelable) e.preventDefault();
      return;
    }
    if (this.active && !this.pinch && !this.viewer.ink.takesFingers) {
      const t = fingers[0];
      this.pan = { id: t.identifier, x: t.clientX, y: t.clientY };
    }
  }

  // A pinch starts: a page turning finishes, and two fingers scrolling stop.
  #begin() {
    clearTimeout(this.sharpTimer);
    clearTimeout(this.easeTimer);
    this.sc.classList.remove('close-up-easing');
    this.viewer.finishAnimation();
    this.viewer.dragCancel();
  }

  #move(e) {
    if (this.#blocked()) {
      this.pan = null;
      return;
    }
    const p = this.pinch;
    const fingers = this.#fingers(e);
    if (p) {
      const a = fingers.find((t) => t.identifier === p.ids[0]);
      const c = fingers.find((t) => t.identifier === p.ids[1]);
      if (!a || !c) return;
      this.multiAt = performance.now();
      const b = this.#box();
      const { m, d } = twoFingers(this.#at(a, b), this.#at(c, b));
      if (!p.decided) {
        if (!(p.d0 > 0) || Math.abs(d / p.d0 - 1) < DECIDE) return; // a two-finger scroll, so far
        // A pinch, from where the fingers are now (so the music doesn't jump).
        Object.assign(p, { decided: true, m0: m, d0: d, start: { ...this.v } });
        this.#begin();
      }
      if (e.cancelable) e.preventDefault();
      this.#set(pinchTo(p.start, p.m0, p.d0, m, d, b.W, b.H));
      return;
    }
    if (this.pan) {
      const t = fingers.find((f) => f.identifier === this.pan.id);
      if (!t) return;
      if (e.cancelable) e.preventDefault();
      const b = this.#box();
      this.#set(panBy(this.v, t.clientX - this.pan.x, t.clientY - this.pan.y, b.W, b.H));
      this.pan.x = t.clientX;
      this.pan.y = t.clientY;
    }
  }

  #end(e) {
    const fingers = this.#fingers(e);
    const p = this.pinch;
    if (p) {
      if (p.ids.every((id) => fingers.some((t) => t.identifier === id))) return;
      this.pinch = null;
      if (!p.decided) return;
      if (settle(this.v) !== this.v) {
        this.reset(true);
        return;
      }
      this.#sharpSoon();
      // A finger still down goes on moving the magnified music.
      if (fingers.length === 1 && !this.viewer.ink.takesFingers) {
        const t = fingers[0];
        this.pan = { id: t.identifier, x: t.clientX, y: t.clientY };
      }
      return;
    }
    if (this.pan && !fingers.some((t) => t.identifier === this.pan.id)) {
      this.pan = null;
      this.#sharpSoon();
    }
  }

  #set(v) {
    this.v = v;
    const on = v.s > 1;
    this.sc.style.transform = on ? `translate(${v.x}px, ${v.y}px) scale(${v.s})` : '';
    this.viewer.root.classList.toggle('close-up', on);
    this.#placeSheet();
  }

  // ---- The sheet the markings show on while magnified ----

  // The pages showing, each where it shows now, magnified.
  #placeSheet() {
    if (!this.active) {
      this.sheet.replaceChildren();
      this.linkSheet.replaceChildren();
      this.onSheet.clear();
      return;
    }
    const { s } = this.v;
    const b = this.#box();
    const part = shownPart(this.v, b.W, b.H);
    const seen = { x: part.x + this.sc.scrollLeft, y: part.y + this.sc.scrollTop, w: part.w, h: part.h };
    const showing = new Set();
    this.viewer.pages.forEach((p, i) => {
      if (!p.el || p.top > seen.y + seen.h || p.top + p.cssH < seen.y) return;
      const left = parseFloat(p.el.style.left) || 0;
      if (!overlap(seen, { x: left, y: p.top, w: p.cssW, h: p.cssH })) return;
      showing.add(i);
      let o = this.onSheet.get(i);
      if (!o) {
        o = this.#sheetPage(p);
        this.onSheet.set(i, o);
      }
      const at = {
        left: `${this.v.x + s * (left - this.sc.scrollLeft)}px`,
        top: `${this.v.y + s * (p.top - this.sc.scrollTop)}px`,
        width: `${p.cssW * s}px`,
        height: `${p.cssH * s}px`,
      };
      Object.assign(o.box.style, at);
      if (o.lbox) Object.assign(o.lbox.style, at);
      if (o.s !== s) this.#sizeSheetPage(o, p);
    });
    for (const [i, o] of this.onSheet) {
      if (!showing.has(i)) {
        o.box.remove();
        if (o.lbox) o.lbox.remove();
        this.onSheet.delete(i);
      }
    }
  }

  // Page p on the sheet: its markings, and a copy of its typed notes.
  #sheetPage(p) {
    const box = document.createElement('div');
    box.className = 'cu-page';
    this.sheet.appendChild(box);
    // Laid out as the page's own layers are (js/ink-draw.js), magnified.
    const at = { pw: p.pw, ph: p.ph, el: box, inkBox: null };
    const o = { box, at, layers: null, notes: null, lbox: null, links: null, s: 0 };
    if (p.links && p.links.childElementCount) {
      o.lbox = document.createElement('div');
      o.lbox.className = 'cu-page';
      o.links = p.links.cloneNode(true);
      o.lbox.appendChild(o.links);
      this.linkSheet.appendChild(o.lbox);
    }
    this.#sizeSheetPage(o, p);
    o.layers = makeLayers(at);
    drawAll(o.layers, this.viewer.ink.store.strokes(p.fileId, p.num), night());
    if (p.texts && p.texts.childElementCount) {
      o.notes = p.texts.cloneNode(true);
      box.appendChild(o.notes);
      this.#sizeSheetPage(o, p);
    }
    return o;
  }

  #sizeSheetPage(o, p) {
    o.s = this.v.s;
    o.at.inkBox = this.viewer.inkBoxAt(p, o.s);
    for (const svg of o.box.querySelectorAll('svg.ink')) placeLayer(svg, o.at);
    if (o.links) placeLayer(o.links, o.at);
    if (o.notes) {
      placeLayer(o.notes, o.at);
      o.notes.style.setProperty('--u', `${o.at.inkBox.width / PAGE_W}px`);
    }
  }

  #sheetPageOf(p) {
    return this.active && p && p.el ? this.onSheet.get(+p.el.dataset.index) || null : null;
  }

  // From js/ink.js. The layer the stroke being written on page p shows in
  // while magnified (null: the page's own).
  liveLayer(p) {
    const o = this.#sheetPageOf(p);
    return o ? liveLayer(o.at) : null;
  }

  // Page p's strokes changed.
  inkChanged(p) {
    const o = this.#sheetPageOf(p);
    if (o) drawAll(o.layers, this.viewer.ink.store.strokes(p.fileId, p.num), night());
  }

  // A stroke on page p is being erased.
  eraseStroke(p, id) {
    const o = this.#sheetPageOf(p);
    if (o) removeStrokeEl(o.layers, id);
  }

  // ---- Drawing the part showing sharp ----

  #sharpSoon() {
    clearTimeout(this.sharpTimer);
    if (this.active) this.sharpTimer = setTimeout(() => this.#sharpen(), SHARP_MS);
  }

  // The part of each page that shows, drawn for the magnification over the
  // page as it's drawn for the screen. Not while a stroke is being written,
  // and not again for the same view.
  async #sharpen() {
    const viewer = this.viewer;
    if (!this.active) return;
    if (viewer.ink.drawing) {
      this.#sharpSoon();
      return;
    }
    const key = `${this.v.s} ${this.v.x} ${this.v.y} ${this.sc.scrollTop}`;
    if (key === this.sharpFor && this.parts.length) return;
    const gen = ++this.sharpGen;
    const b = this.#box();
    const part = shownPart(this.v, b.W, b.H);
    const seen = { x: part.x + this.sc.scrollLeft, y: part.y + this.sc.scrollTop, w: part.w, h: part.h };
    const k = Math.min(window.devicePixelRatio || 1, MAX_DPR) * this.v.s;
    const made = [];
    const free = (c) => { c.width = 0; c.height = 0; };
    for (const p of viewer.pages) {
      if (!p.el || p.top > seen.y + seen.h || p.top + p.cssH < seen.y) continue;
      const left = parseFloat(p.el.style.left) || 0;
      const r = overlap(seen, { x: left, y: p.top, w: p.cssW, h: p.cssH });
      if (!r) continue;
      const on = { x: r.x - left, y: r.y - p.top, w: r.w, h: r.h }; // on the page
      let c = null;
      try {
        c = await viewer.drawPart(p, on, k);
      } catch (e) {
        console.warn('Close-up drawing failed', e);
      }
      if (gen !== this.sharpGen) {
        if (c) free(c);
        made.forEach((m) => free(m.c));
        return;
      }
      if (c) made.push({ p, c, on });
    }
    this.#dropParts();
    this.sharpFor = key;
    for (const { p, c, on } of made) {
      c.className = 'closeup';
      Object.assign(c.style, { left: `${on.x}px`, top: `${on.y}px`, width: `${on.w}px`, height: `${on.h}px` });
      // Over the page's drawing, under its markings.
      const pdf = p.el.querySelector('canvas.pdf');
      p.el.insertBefore(c, pdf ? pdf.nextSibling : p.el.firstChild);
      this.parts.push({ c });
    }
  }

  #dropParts() {
    for (const { c } of this.parts) {
      c.remove();
      c.width = 0;
      c.height = 0;
    }
    this.parts = [];
    this.sharpFor = '';
  }
}

function night() {
  return !!getSettings().nightMode;
}
