import { OPS } from 'pdfjs-dist';
import { apply, bboxOf, boxCorners, displaySize, intersects, invert, multiply, pageToDisplay, translation } from '../core/geometry.js';
import { annotationBBox, diffAnnotations } from '../core/annotations.js';
import { canvasBytes, fitScale, PageCache } from '../core/cache.js';
import { imageQuads, sparedQuads } from '../core/imagemask.js';
import { invertPixels } from '../core/color.js';
import { contentSize, pageMargins } from '../core/pages.js';
import { drawAnnotation, drawTemplate, images } from './paint.js';

export const sameLayout = (a, b) => a.length === b.length && a.every((p, i) => p.id === b[i].id && p.rotation === b[i].rotation && p.width === b[i].width && p.height === b[i].height);

const CSS = 96 / 72, GAP = 18, MAX_SIDE = 8192, THUMB_W = 132;

/**
 * Virtualisierte Seitenansicht. Alle Canvases (Seite, Tinte, Vorschaubilder, Live-Ebene) werden im PageCache reserviert,
 * bevor sie angelegt werden – das Budget ist damit eine harte Obergrenze für Canvas-Pixelspeicher.
 */
export class Viewer {
  constructor({ scroller, stage, live, limit, onChange }) {
    Object.assign(this, { scroller, stage, live, onChange });
    this.pages = []; this.sources = new Map(); this.aborted = new Promise((ok) => { this.stop = ok; }); this.views = new Map(); this.thumbs = new Map();
    this.zoom = 1; this.dark = false; this.spareImages = true; this.hidden = new Set();
    this.boxes = []; this.current = 0; this.serial = 0; this.cycle = 0; this.quads = new Map();
    this.stats = { baseRenders: 0, inkFull: 0, inkDirty: 0, inkAppend: 0, liveSegments: 0 };
    this.cache = new PageCache(limit, (_k, v) => {
      if (!v) return;
      if (v.owner[v.slot] === v) v.owner[v.slot] = null; else if (this.pending === v) this.task?.cancel(); // mitten im Rendern verdrängt
      v.canvas.remove(); v.canvas.width = v.canvas.height = 0;
    });
    this.lctx = live.getContext('2d', { desynchronized: true });
    scroller.addEventListener('scroll', () => this.schedule(), { passive: true });
    new ResizeObserver(() => { this.resizeLive(); this.layout(); }).observe(scroller);
    this.resizeLive();
  }
  get dpr() { return window.devicePixelRatio || 1; }

  resizeLive() {
    const w = Math.ceil(this.scroller.clientWidth * this.dpr), h = Math.ceil(this.scroller.clientHeight * this.dpr);
    if (this.live.width === w && this.live.height === h && this.cache.has('live')) return;
    const take = () => this.cache.reserve('live', canvasBytes(w, h), { pinned: true });
    let ok = take();
    if (!ok) { for (const k of this.cache.keys()) this.cache.pin(k, false); ok = take(); } // ohne Live-Ebene sähe man beim Zeichnen nichts
    this.live.width = ok ? w : 1; this.live.height = ok ? h : 1;
    this.live.style.width = `${this.scroller.clientWidth}px`; this.live.style.height = `${this.scroller.clientHeight}px`;
  }
  setLimit(bytes) { this.cache.setLimit(bytes); this.resizeLive(); this.update(); }
  reset(sources) {
    this.task?.cancel(); this.stop?.(); this.aborted = new Promise((ok) => { this.stop = ok; }); this.sources = sources; this.quads.clear();
    for (const v of this.views.values()) v.el.remove();
    this.views.clear(); for (const k of this.cache.keys()) if (k !== 'live') this.cache.delete(k);
    this.scroller.scrollTop = 0; this.hidden = new Set(); images.clear();
  }
  /** Nachgeladene Bilder: Tinte und Vorschaubilder einmal neu aufbauen. */
  redrawInk() { for (const v of this.views.values()) if (v.ink) v.ink.sig = ''; for (const t of this.thumbs.values()) if (t.thumb) t.thumb.sig = ''; this.update(); }
  setPages(pages) {
    const same = sameLayout(pages, this.pages);
    this.pages = pages;
    if (same) this.update(); else this.layout();
  }
  layout() {
    let y = GAP, maxW = 0;
    const cw = this.scroller.clientWidth, z = this.zoom * CSS;
    this.boxes = this.pages.map((p) => {
      const d = displaySize(p), b = { w: d.width * z, h: d.height * z, y }; y += b.h + GAP; maxW = Math.max(maxW, b.w); return b;
    });
    const W = Math.max(cw, maxW + 2 * GAP);
    for (const b of this.boxes) b.x = Math.max(GAP, (W - b.w) / 2);
    this.stage.style.width = `${W}px`; this.stage.style.height = `${y}px`;
    this.update();
  }
  setZoom(z, ax = this.scroller.clientWidth / 2, ay = this.scroller.clientHeight / 2) {
    z = Math.max(0.1, Math.min(8, z));
    const s = this.scroller, i = this.indexAt(ay, true), b = this.boxes[i];
    if (!b) { this.zoom = z; return; }
    const u = (s.scrollLeft + ax - b.x) / b.w, v = (s.scrollTop + ay - b.y) / b.h;
    this.zoom = z; this.layout();
    const n = this.boxes[i]; s.scrollLeft = n.x + u * n.w - ax; s.scrollTop = n.y + v * n.h - ay; this.update();
  }
  fitWidth() {
    const p = this.pages[this.current]; if (!p) return;
    this.setZoom((this.scroller.clientWidth - 2 * GAP - 4) / (displaySize(p).width * CSS), undefined, 1); this.goto(this.current);
  }
  goto(i) { const b = this.boxes[Math.max(0, Math.min(this.pages.length - 1, i))]; if (b) { this.scroller.scrollTop = b.y - GAP / 2; this.update(); } }
  /** Seitenindex an lokaler y-Position (nearest: nächstgelegene statt null). */
  indexAt(ly, nearest = false) {
    const y = ly + this.scroller.scrollTop; let best = -1, dist = Infinity;
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i], d = y < b.y ? b.y - y : y > b.y + b.h ? y - b.y - b.h : 0;
      if (d < dist) { dist = d; best = i; } if (d === 0) break;
    }
    return nearest || dist === 0 ? best : -1;
  }
  hit(lx, ly) {
    const i = this.indexAt(ly), b = this.boxes[i], x = lx + this.scroller.scrollLeft;
    return b && x >= b.x && x <= b.x + b.w ? this.pages[i] : null;
  }
  /** Seitenraum → lokale CSS-Pixel des Ansichtsfensters. */
  matrix(page) {
    const i = this.pages.findIndex((p) => p.id === page.id), b = this.boxes[i];
    return multiply(translation(b.x - this.scroller.scrollLeft, b.y - this.scroller.scrollTop), pageToDisplay(page.rotation, page.width, page.height, this.zoom * CSS));
  }
  toPage(page, lx, ly) { return apply(invert(this.matrix(page)), lx, ly); }

  // ---------- Live-Ebene ----------
  beginLive(page, opacity = 1) {
    this.clearLive(); const c = this.lctx, d = this.dpr;
    this.live.style.opacity = opacity; c.save();
    c.setTransform(...multiply([d, 0, 0, d, 0, 0], this.matrix(page)));
    c.beginPath(); c.rect(0, 0, page.width, page.height); c.clip();
    return c;
  }
  clearLive() { this.lctx.restore(); this.lctx.setTransform(1, 0, 0, 1, 0, 0); this.lctx.clearRect(0, 0, this.live.width, this.live.height); this.live.style.opacity = 1; }
  setHidden(ids) { this.hidden = new Set(ids); this.update(); }

  // ---------- Sichtbarkeit & Rendering ----------
  schedule() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.update(); }); }
  view(page) {
    let v = this.views.get(page.id);
    if (!v) { v = { id: page.id, el: Object.assign(document.createElement('div'), { className: 'page' }), base: null, ink: null }; this.views.set(page.id, v); }
    return v;
  }
  update() {
    const top = this.scroller.scrollTop, h = this.scroller.clientHeight; this.cycle++;
    this.visible = []; this.near = [];
    const alive = new Set();
    this.pages.forEach((p, i) => {
      const b = this.boxes[i]; if (!b) return; alive.add(p.id);
      const vis = b.y < top + h && b.y + b.h > top;
      if (vis) this.visible.push(p); else if (b.y < top + 2 * h && b.y + b.h > top - h) this.near.push(p);
    });
    const show = new Set([...this.visible, ...this.near].map((p) => p.id));
    for (const [id, v] of this.views) if (!show.has(id)) { v.el.remove(); if (!alive.has(id)) { for (const s of ['base', 'ink']) if (v[s]) this.cache.delete(v[s].key); this.views.delete(id); } }
    for (const p of [...this.visible, ...this.near]) {
      const v = this.view(p), b = this.boxes[this.pages.indexOf(p)];
      Object.assign(v.el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px`, background: this.dark ? '#000' : '#fff' });
      if (!v.el.isConnected) this.stage.append(v.el);
      this.syncInk(p, v);
    }
    const cur = Math.max(0, this.indexAt(h * 0.4, true));
    this.current = cur;
    this.repin(); this.onChange?.(); this.pump();
  }
  repin() {
    const vis = new Set([...this.visible, ...this.near].map((p) => p.id));
    for (const k of this.cache.keys()) {
      const [kind, id] = k.split('|');
      if (kind !== 'live') this.cache.pin(k, kind === 'thumb' ? !!this.thumbs.get(id)?.visible : vis.has(id));
    }
  }
  /** Obergrenze je Canvas: alle sichtbaren Seiten (Seite + Tinte) plus ein Puffer für flackerfreien Austausch müssen passen. */
  maxCanvasBytes() { return Math.max(4, (this.cache.limit - canvasBytes(this.live.width, this.live.height)) * 0.92 / (2 * Math.max(1, this.visible.length) + 1)); }
  pixelScale(p) {
    const want = this.zoom * CSS * this.dpr;
    return Math.min(fitScale(p.width, p.height, want, this.maxCanvasBytes()), MAX_SIDE / Math.max(p.width, p.height));
  }
  sig(p) { return `${p.kind}:${p.srcId ?? p.template}:${p.srcIndex ?? ''}:${p.rotation}:${p.width}x${p.height}:${this.dark}:${this.spareImages}`; }

  allocate(kind, p, owner, slot, w, h, near) {
    const key = `${kind}|${p.id}|${++this.serial}`, bytes = canvasBytes(w, h), opt = { pinned: true };
    let ok = this.cache.reserve(key, bytes, opt);
    if (!ok && !near) { // Sichtbares geht vor: Nachbarseiten, Vorschaubilder und zuletzt die alte Version opfern
      const vis = new Set(this.visible.map((q) => q.id));
      for (const k of this.cache.keys()) { const [t, id] = k.split('|'); if (t === 'thumb' || (t !== 'live' && !vis.has(id))) this.cache.pin(k, false); }
      ok = this.cache.reserve(key, bytes, opt);
      if (!ok && owner[slot]) { this.cache.delete(owner[slot].key); ok = this.cache.reserve(key, bytes, opt); }
    }
    if (!ok) return null;
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(w); canvas.height = Math.ceil(h);
    const e = { key, canvas, owner, slot }; this.cache.set(key, e); return e;
  }
  install(e) {
    const old = e.owner[e.slot];
    if (!this.cache.has(e.key)) return false;
    e.owner[e.slot] = e; if (old) this.cache.delete(old.key);
    return true;
  }

  syncInk(p, v) {
    const list = this.hidden.size ? p.annots.filter((a) => !this.hidden.has(a.id)) : p.annots;
    const scale = this.pixelScale(p), sig = `${p.rotation}:${p.width}x${p.height}:${this.dark}`;
    let ink = v.ink;
    if (!list.length && !ink) return;
    const isNear = !this.visible.includes(p);
    if (!ink || ink.sig !== sig || Math.abs(ink.scale - scale) > 1e-6) {
      const d = displaySize(p), e = this.allocate('ink', p, v, 'ink', d.width * scale, d.height * scale, isNear);
      if (!e) { this.inkMissed ||= !isNear; return; }
      Object.assign(e, { sig, scale, list: [] });
      e.canvas.className = 'ink'; e.ctx = e.canvas.getContext('2d');
      e.ctx.setTransform(...pageToDisplay(p.rotation, p.width, p.height, scale));
      for (const a of list) drawAnnotation(e.ctx, a, this.dark);
      e.list = list; this.stats.inkFull++;
      if (this.install(e)) v.el.append(e.canvas);
      return;
    }
    const diff = diffAnnotations(ink.list, list); ink.list = list;
    if (!diff) return;
    if (diff.append) { for (const a of diff.append) drawAnnotation(ink.ctx, a, this.dark); this.stats.inkAppend++; return; }
    // Nur das betroffene Rechteck löschen (auf ganze Gerätepixel erweitert) und Schnittmenge neu zeichnen
    const c = ink.ctx, m = c.getTransform(), M = [m.a, m.b, m.c, m.d, m.e, m.f], px = bboxOf(boxCorners(diff.dirty).map((q) => apply(M, ...q)), 2);
    const x = Math.max(0, Math.floor(px.x0)), y = Math.max(0, Math.floor(px.y0)), w = Math.min(ink.canvas.width, Math.ceil(px.x1)) - x, h = Math.min(ink.canvas.height, Math.ceil(px.y1)) - y;
    if (w <= 0 || h <= 0) return;
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.clearRect(x, y, w, h); c.setTransform(...M);
    const I = invert(M), area = bboxOf([[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map((q) => apply(I, ...q)));
    for (const a of list) if (intersects(annotationBBox(a), area)) drawAnnotation(c, a, this.dark);
    c.restore(); this.stats.inkDirty++;
  }

  next() {
    const stale = (p, near) => {
      const v = this.view(p), s = this.sig(p), scale = this.pixelScale(p);
      if (v.failed === s || v.skip === this.cycle) return null;
      if (v.base && v.base.sig === s && Math.abs(v.base.scale - scale) < 1e-6) return null;
      return { p, v, s, scale, near };
    };
    for (const p of this.visible) { const j = stale(p, false); if (j) return j; }
    for (const p of this.near) { const j = stale(p, true); if (j) return j; }
    for (const p of this.pages) {
      const t = this.thumbs.get(p.id);
      if (!t?.visible || t.skip === this.cycle) continue;
      const s = `${this.sig(p)}`; if (t.failed === s) continue;
      if (!t.thumb || t.thumb.sig !== s || t.thumb.annots !== p.annots) return { p, t, s, near: true };
    }
    return null;
  }
  async pump() {
    if (this.pumping) {
      const j = this.job; // laufenden Auftrag abbrechen, wenn er nicht mehr zum Sichtbaren gehört
      if (j && !j.t && ((!this.visible.includes(j.p) && !this.near.includes(j.p)) || this.sig(j.p) !== j.s || Math.abs(this.pixelScale(j.p) - j.scale) > 1e-6)) this.task?.cancel();
      return;
    }
    this.pumping = true; let done = 0;
    try { let j; while ((j = this.next())) { this.job = j; await this.render(j); this.job = null; done++; } } finally { this.pumping = false; this.job = null; }
    // Fehlte Platz für eine Tintenebene, nach dem Austausch der großen Canvases erneut versuchen (nur bei Fortschritt)
    if (this.inkMissed && done) { this.inkMissed = false; this.update(); return; }
    this.idle?.();
  }
  async render({ p, v, t, s, scale, near }) {
    const d = displaySize(p), owner = v ?? t;
    if (t) scale = (THUMB_W * Math.min(2, this.dpr)) / d.width;
    const e = this.allocate(t ? 'thumb' : 'base', p, owner, t ? 'thumb' : 'base', d.width * scale, d.height * scale, near);
    if (!e) { owner.skip = this.cycle; return; }
    const annots = p.annots, sources = this.sources; this.pending = e;
    try {
      const ctx = e.canvas.getContext('2d', { alpha: false });
      if (p.kind === 'blank') { ctx.setTransform(...pageToDisplay(p.rotation, p.width, p.height, scale)); drawTemplate(ctx, p, this.dark); }
      else await Promise.race([this.renderPdf(p, e.canvas, scale), this.aborted]); // geschlossene Dokumente antworten nicht mehr
      if (sources !== this.sources) { this.cache.delete(e.key); return; }
      if (t) { ctx.setTransform(...pageToDisplay(p.rotation, p.width, p.height, scale)); for (const a of annots) drawAnnotation(ctx, a, this.dark); }
      if (this.cache.has(e.key)) {
        Object.assign(e, { sig: s, scale, annots }); this.stats.baseRenders += t ? 0 : 1;
        if (this.install(e)) owner.el.prepend(e.canvas);
      }
    } catch (err) {
      this.cache.delete(e.key);
      if (err?.name !== 'RenderingCancelledException' && sources === this.sources) { owner.failed = s; console.error('Seite nicht darstellbar', err); owner.el.classList.add('error'); }
    } finally { this.pending = null; }
  }
  async renderPdf(p, canvas, scale) {
    const dark = this.dark, spare = this.spareImages, page = await this.sources.get(p.srcId).doc.getPage(p.srcIndex + 1);
    const content = contentSize(p), full = displaySize(p), m = pageMargins(p), k = pageToDisplay(p.rotation, p.width, p.height, scale);
    // Eckpunkte des ursprünglichen Inhalts in Canvas-Pixeln; außerhalb davon liegen angefügte Ränder
    const area = bboxOf([[m.left, m.top], [m.left + content.width, m.top + content.height]].map((q) => apply(k, ...q)));
    try {
      const unit = page.getViewport({ scale: 1, rotation: p.rotation }), viewport = page.getViewport({ scale: (scale * displaySize(content).width) / unit.width, rotation: p.rotation, offsetX: area.x0, offsetY: area.y0 });
      const task = this.task = page.render({ canvas, viewport, background: '#ffffff' });
      try { await task.promise; } finally { if (this.task === task) this.task = null; }
      if (p.margins) { // Inhalt außerhalb der ursprünglichen Seite bleibt auch im neuen Rand unsichtbar (wie im Export)
        const c = canvas.getContext('2d'), W = full.width * scale, H = full.height * scale, { x0, y0, x1, y1 } = area; c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#fff';
        for (const r of [[0, 0, W + 1, y0], [0, y1, W + 1, H - y1 + 1], [0, y0, x0, y1 - y0], [x1, y0, W - x1 + 1, y1 - y0]]) if (r[2] > 1 && r[3] > 1) c.fillRect(...r);
      }
      if (!dark) return;
      let quads = [];
      if (spare) {
        const key = `${p.srcId}|${p.srcIndex}`;
        if (!this.quads.has(key)) this.quads.set(key, sparedQuads(imageQuads(await page.getOperatorList(), OPS), content.width, content.height));
        quads = this.quads.get(key).map((q) => q.map(([x, y]) => viewport.convertToViewportPoint(x, y)));
      }
      const ctx = canvas.getContext('2d');
      for (let y = 0; y < canvas.height; y += 512) {
        const img = ctx.getImageData(0, y, canvas.width, Math.min(512, canvas.height - y));
        invertPixels(img.data, canvas.width, y, quads); ctx.putImageData(img, 0, y);
      }
    } finally { page.cleanup(); } // dekodierte Bilder/Operatorlisten von pdf.js sofort freigeben
  }
  whenIdle() { return new Promise((ok) => { const f = () => (this.pumping ? (this.idle = () => { this.idle = null; setTimeout(f); }) : ok()); f(); }); }
}
