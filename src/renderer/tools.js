import { apply, bboxOf, boxCorners, invert, rotationMatrix, scaleOf, scaling, translation, multiply } from '../core/geometry.js';
import { createAnnotation, ellipsePoints, hitTest, rectPoints, strokeSegment, transformAnnotation } from '../core/annotations.js';
import { darkColor } from '../core/color.js';
import * as L from '../core/lasso.js';
import * as R from '../core/ruler.js';
import { drawAnnotation, drawSegment } from './paint.js';

const DRAW = new Set(['pen', 'highlighter', 'line', 'arrow']);
const svg = (s) => { const t = document.createElementNS('http://www.w3.org/2000/svg', 'g'); t.innerHTML = s; return t; };

/** Zeigereingabe, Lasso-Auswahl, Lineal. `app` liefert tool/settings/commit. */
export class Tools {
  constructor(viewer, overlay, app) {
    Object.assign(this, { viewer, overlay, app }); this.selection = null; this.textSel = null; this.findHits = null; this.ruler = null; this.touches = new Map(); this.pointer = [0, 0];
    this.gRuler = svg(''); this.gFind = svg(''); this.gSel = svg(''); this.gTmp = svg(''); overlay.append(this.gRuler, this.gFind, this.gSel, this.gTmp);
    const s = viewer.scroller;
    s.addEventListener('pointerdown', (e) => this.down(e));
    s.addEventListener('pointermove', (e) => this.move(e));
    s.addEventListener('pointerup', (e) => this.up(e)); s.addEventListener('pointercancel', (e) => this.cancel(e));
    s.addEventListener('dblclick', (e) => this.dbl(e));
    s.addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.pointerType !== 'pen') this.context(e); });
    s.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }
  local(e) { const r = this.viewer.scroller.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  tint(c) { return this.viewer.dark ? darkColor(c) : c; }

  down(e) {
    if (this.app.finishText()) { e.preventDefault(); return; }
    const [x, y] = this.local(e), s = this.viewer.scroller;
    if (e.clientX - s.getBoundingClientRect().left > s.clientWidth || y > s.clientHeight) return; // Bildlaufleiste
    e.preventDefault(); s.setPointerCapture(e.pointerId);
    if (e.pointerType === 'pen') this.penSeen = true;
    if (e.pointerType === 'touch') {
      // Handballen: sobald ein Stift benutzt wurde, zeichnet Berührung nie; zwei Finger zoomen immer
      this.touches.set(e.pointerId, [x, y]);
      if (this.touches.size > 1) { if (this.action?.live) this.abort(); this.action = null; this.pinch = null; return; }
      if (this.penSeen || !this.app.fingerDraw) { this.action = this.rulerDrag(x, y) ?? this.pan(x, y); return; }
    }
    if (this.action) return;
    if (e.button === 2) { if (e.pointerType === 'pen') this.app.radial(e.clientX, e.clientY); return; } // Maus: siehe context()
    const page = this.viewer.hit(x, y), tool = e.buttons & 32 ? 'eraser' : this.app.tool;
    if (e.button === 1 || tool === 'pan') { this.action = this.pan(x, y); return; }
    let edge = null;
    if (this.ruler) {
      if (DRAW.has(tool) && !this.onHandle(x, y)) edge = R.findSnapEdge(this.ruler, x, y, 14);
      if (edge === null) { this.action = this.rulerDrag(x, y); if (this.action) return; }
    }
    if (tool === 'select') {
      this.action = this.selectionDrag(x, y);
      if (this.action) return;
      if (!page) { this.select(null); return; }
      const inv = invert(this.viewer.matrix(page)), ids = L.selectAt(page.annots, ...apply(inv, x, y), 6 * scaleOf(inv));
      if (ids.length) { this.select({ pageId: page.id, ids }); this.action = this.selectionDrag(x, y); }
      else { this.select(null); this.action = this.marquee(page, x, y); }
      return;
    }
    if (tool === 'lasso') { this.action = this.selectionDrag(x, y) ?? (page ? this.lasso(page, x, y) : null); if (!page && !this.action) this.select(null); return; }
    this.select(null);
    if (!page) return;
    if (tool === 'eraser') this.action = this.eraser(page, x, y);
    else if (tool === 'text') this.action = { up: () => this.app.editText(page, this.viewer.toPage(page, x, y), this.textAt(page, x, y)) };
    else if (tool === 'pen' || tool === 'highlighter') this.action = this.stroke(page, e, x, y, edge, tool);
    else this.action = this.shape(page, x, y, edge, tool);
  }
  /** Rechtsklick: trifft er eine nicht ausgewählte Anmerkung, wird sie zuerst ausgewählt. */
  context(e) {
    if (this.busy) this.abort(); const [x, y] = this.local(e), page = this.viewer.hit(x, y); if (!page) return;
    const b = this.selection?.pageId === page.id && this.selBox(), inside = b && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    if (!inside) {
      const inv = invert(this.viewer.matrix(page)), ids = L.selectAt(page.annots, ...apply(inv, x, y), 5 * scaleOf(inv));
      if (ids.length) this.app.pickAnnots(page.id, ids); else if (this.selection) this.select(null);
    }
    this.app.contextMenu(page, this.viewer.toPage(page, x, y), e.clientX, e.clientY);
  }
  move(e) {
    const p = this.local(e); this.pointer = [e.clientX, e.clientY];
    if (e.pointerType === 'touch' && this.touches.size > 1 && this.touches.has(e.pointerId)) { this.touches.set(e.pointerId, p); this.pinchMove(); return; }
    this.action?.move?.(e, ...p);
  }
  up(e) {
    this.touches.delete(e.pointerId); if (this.touches.size < 2) this.pinch = null;
    const a = this.action; this.action = null; a?.up?.(e, ...this.local(e));
  }
  cancel(e) { this.touches.delete(e.pointerId); this.pinch = null; this.abort(); }
  abort() { const a = this.action; this.action = null; a?.cancel?.(); this.viewer.clearLive(); this.viewer.setHidden([]); this.gTmp.innerHTML = ''; }
  get busy() { return !!this.action; }

  pan(x, y) { const s = this.viewer.scroller; let l = [x, y]; return { move: (_e, a, b) => { s.scrollLeft -= a - l[0]; s.scrollTop -= b - l[1]; l = [a, b]; } }; }
  pinchMove() {
    const [a, b] = [...this.touches.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (this.pinch) {
      const s = this.viewer.scroller; s.scrollLeft -= c[0] - this.pinch.c[0]; s.scrollTop -= c[1] - this.pinch.c[1];
      this.viewer.setZoom((this.pinch.z * d) / this.pinch.d, ...c); this.pinch.c = c;
    } else this.pinch = { d: Math.max(20, d), z: this.viewer.zoom, c };
  }
  wheel(e) {
    if (this.busy) { e.preventDefault(); return; }
    const [x, y] = this.local(e);
    if (this.ruler && R.contains(this.ruler, x, y)) { e.preventDefault(); this.turnRuler(Math.sign(e.deltaY || e.deltaX) * (e.shiftKey ? 0.1 : 1)); return; }
    if (e.ctrlKey) { e.preventDefault(); this.viewer.setZoom(this.viewer.zoom * Math.exp(-e.deltaY * 0.0016), x, y); }
  }

  // ---------- Zeichnen ----------
  stroke(page, e, x, y, edge, tool) {
    const v = this.viewer, { color, width } = this.app.settings[tool], opacity = tool === 'highlighter' ? 0.38 : 1;
    const inv = invert(v.matrix(page)), px = 1 / scaleOf(inv), pts = [], constant = opacity < 1 || edge !== null;
    const off = (width * px) / 2, ruler = this.ruler;
    const add = (ev, lx, ly) => {
      if (edge !== null) [lx, ly] = R.snapToEdge(ruler, edge, lx, ly, off);
      const q = apply(inv, lx, ly), l = pts[pts.length - 1];
      if (l && Math.hypot(q[0] - l[0], q[1] - l[1]) * px < 0.6) return;
      pts.push([+q[0].toFixed(3), +q[1].toFixed(3), constant || ev.pointerType !== 'pen' ? 0.5 : +(ev.pressure || 0.5).toFixed(3)]);
      if (pts.length > 1) { const s = strokeSegment(pts, pts.length - 1, width); if (opacity < 1) s.width = width; drawSegment(ctx, s); v.stats.liveSegments++; }
    };
    // Transparenz über CSS auf der ganzen Ebene: überlappende Segmente dunkeln nicht nach
    const ctx = v.beginLive(page, opacity); ctx.strokeStyle = this.tint(color); ctx.lineCap = ctx.lineJoin = 'round';
    const r = v.scroller.getBoundingClientRect(); add(e, x, y);
    return {
      live: true,
      move: (ev) => { const list = ev.getCoalescedEvents?.() ?? []; for (const c of list.length ? list : [ev]) add(c, c.clientX - r.left, c.clientY - r.top); },
      up: () => { this.commitAdd(page, createAnnotation({ type: 'stroke', points: pts, color, width, opacity })); },
      cancel: () => {},
    };
  }
  shape(page, x, y, edge, tool) {
    const v = this.viewer, { color, width } = this.app.settings[tool], inv = invert(v.matrix(page)), off = (width / scaleOf(inv)) / 2;
    const snap = (a, b) => (edge !== null ? R.snapToEdge(this.ruler, edge, a, b, off) : [a, b]);
    const start = snap(x, y); let ann = null;
    return {
      live: true,
      move: (e, a, b) => {
        let end = snap(a, b);
        if (e.shiftKey && edge === null) {
          if (tool === 'line' || tool === 'arrow') end = R.constrainLine(start, end);
          else { const d = Math.max(Math.abs(a - x), Math.abs(b - y)); end = [x + Math.sign(a - x || 1) * d, y + Math.sign(b - y || 1) * d]; }
        }
        if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 3) return;
        const p = apply(inv, ...start), q = apply(inv, ...end);
        ann = createAnnotation({ type: tool, color, width, points: tool === 'rect' ? rectPoints(p, q) : tool === 'ellipse' ? ellipsePoints(p, q) : [p, q] });
        drawAnnotation(v.beginLive(page), ann, v.dark);
        if (tool === 'line' || tool === 'arrow') this.label(end, `${R.lineAngle(start, end).toFixed(1).replace('.', ',')}°  ${((Math.hypot(q[0] - p[0], q[1] - p[1]) * 2.54) / 72).toFixed(1).replace('.', ',')} cm`);
      },
      up: () => { this.gTmp.innerHTML = ''; if (ann) this.commitAdd(page, ann); else v.clearLive(); },
    };
  }
  label([x, y], text) { this.gTmp.innerHTML = `<text class="lab" x="${x + 14}" y="${y - 12}">${text}</text>`; }
  commitAdd(page, ann) { this.app.commitAnnots(page.id, (l) => [...l, ann]); this.viewer.clearLive(); }

  eraser(page, x, y) {
    const v = this.viewer, inv = invert(v.matrix(page)), radius = 7 * scaleOf(inv), gone = new Set(); let last = [x, y];
    const at = (a, b) => {
      const n = Math.max(1, Math.ceil(Math.hypot(a - last[0], b - last[1]) / 5)), before = gone.size;
      for (let i = 1; i <= n; i++) { const q = apply(inv, last[0] + ((a - last[0]) * i) / n, last[1] + ((b - last[1]) * i) / n); for (const an of page.annots) if (!gone.has(an.id) && hitTest(an, ...q, radius)) gone.add(an.id); }
      last = [a, b]; if (gone.size !== before) v.setHidden(gone);
    };
    at(x, y);
    return { move: (_e, a, b) => at(a, b), up: () => { v.hidden = new Set(); if (gone.size) this.app.commitAnnots(page.id, (l) => L.deleteSelection(l, [...gone])); else v.update(); } };
  }
  textAt(page, x, y) { const [px, py] = this.viewer.toPage(page, x, y); return page.annots.findLast((a) => a.type === 'text' && hitTest(a, px, py, 2)) ?? null; }
  dbl(e) {
    const [x, y] = this.local(e), page = this.viewer.hit(x, y); if (!page || (this.app.tool !== 'lasso' && this.app.tool !== 'select')) return;
    const t = this.textAt(page, x, y); if (t) { this.select(null); this.app.editText(page, t.points[0], t); }
  }

  // ---------- Auswahl, Lasso & Transformation ----------
  marquee(page, x, y) {
    const v = this.viewer; let ex = x, ey = y;
    return {
      move: (_e, a, b) => {
        ex = a; ey = b;
        const rx = Math.min(x, a), ry = Math.min(y, b), rw = Math.abs(a - x), rh = Math.abs(b - y);
        this.gTmp.innerHTML = `<rect class="lasso" x="${rx}" y="${ry}" width="${rw}" height="${rh}"/>`;
      },
      up: () => {
        this.gTmp.innerHTML = '';
        if (Math.abs(ex - x) < 5 && Math.abs(ey - y) < 5) return;
        const inv = invert(v.matrix(page)), x0 = Math.min(x, ex), y0 = Math.min(y, ey), x1 = Math.max(x, ex), y1 = Math.max(y, ey);
        const poly = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => apply(inv, ...p));
        const ids = L.selectByLasso(page.annots, poly);
        this.select(ids.length ? { pageId: page.id, ids } : null);
      },
    };
  }
  lasso(page, x, y) {
    this.select(null); const pts = [[x, y]], v = this.viewer;
    return {
      move: (_e, a, b) => { pts.push([a, b]); this.gTmp.innerHTML = `<polygon class="lasso" points="${pts.map((p) => p.join()).join(' ')}"/>`; },
      up: () => {
        this.gTmp.innerHTML = ''; const inv = invert(v.matrix(page)), b = bboxOf(pts), tap = b.x1 - b.x0 < 5 && b.y1 - b.y0 < 5;
        const ids = tap ? L.selectAt(page.annots, ...apply(inv, x, y), 6 * scaleOf(inv)) : L.selectByLasso(page.annots, pts.map((p) => apply(inv, ...p)));
        this.select(ids.length ? { pageId: page.id, ids } : null);
      },
    };
  }
  select(sel) { this.selection = sel; this.textSel = null; this.drawSelection(); this.app.selectionChanged(); }
  /** Markierter Seitentext: {pageId, text, quads} in Seitenkoordinaten. */
  selectText(sel) { this.select(null); this.textSel = sel; this.drawSelection(); }
  selPage() { return this.selection && this.viewer.pages.find((p) => p.id === this.selection.pageId); }
  /** Auswahlrahmen in lokalen Pixeln (Seitendrehung in 90°-Schritten hält ihn achsenparallel). */
  selBox() {
    const p = this.selPage(); if (!p) return null;
    const b = L.selectionBBox(p.annots, this.selection.ids); if (!b) return null;
    const m = this.viewer.matrix(p); return bboxOf(boxCorners(b).map((c) => apply(m, ...c)), 4);
  }
  handles(b) { return { corners: boxCorners(b), rot: [(b.x0 + b.x1) / 2, b.y0 - 26] }; }
  selectionDrag(x, y) {
    const b = this.selBox(); if (!b) return null;
    const page = this.selPage(), ids = this.selection.ids, v = this.viewer, M = v.matrix(page), inv = invert(M), h = this.handles(b), near = (p) => Math.hypot(p[0] - x, p[1] - y) <= 11;
    let matrixFor = null; const ci = h.corners.findIndex(near);
    if (near(h.rot)) {
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, a0 = Math.atan2(y - cy, x - cx);
      matrixFor = (e, a, c) => { let r = Math.atan2(c - cy, a - cx) - a0; if (e.shiftKey) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12); this.label([a, c], `${R.readableAngle((r * 180) / Math.PI)}°`); return rotationMatrix(r, cx, cy); };
    } else if (ci >= 0) {
      const o = h.corners[(ci + 2) % 4], ux = x - o[0], uy = y - o[1], len2 = ux * ux + uy * uy;
      matrixFor = (_e, a, c) => { const s = Math.max(0.05, ((a - o[0]) * ux + (c - o[1]) * uy) / len2); this.label([a, c], `${Math.round(s * 100)} %`); return scaling(s, ...o); };
    } else if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) matrixFor = (_e, a, c) => translation(a - x, c - y);
    else return null;
    const chosen = page.annots.filter((a) => ids.includes(a.id)); let T = null;
    return {
      live: true,
      move: (e, a, c) => {
        if (!T && Math.hypot(a - x, c - y) < 2) return;
        if (!T) v.setHidden(ids);
        T = multiply(inv, multiply(matrixFor(e, a, c), M)); // Bildschirm-Transformation in den Seitenraum übertragen
        const ctx = v.beginLive(page); for (const an of chosen) drawAnnotation(ctx, transformAnnotation(an, T), v.dark);
        this.gSel.innerHTML = '';
      },
      up: () => { this.gTmp.innerHTML = ''; v.hidden = new Set(); if (T) this.app.commitAnnots(page.id, (l) => L.transformSelection(l, ids, T)); v.clearLive(); this.drawSelection(); },
      cancel: () => this.drawSelection(),
    };
  }
  drawSelection() {
    const b = this.selBox(), bar = this.app.selbar; bar.hidden = !b;
    if (!b) {
      const t = this.textSel, p = t && this.viewer.pages.find((q) => q.id === t.pageId), m = p && this.viewer.matrix(p);
      this.gSel.innerHTML = p ? `<path class="tsel" d="${t.quads.map((q) => `M${q.map((c) => apply(m, ...c).map((v) => v.toFixed(1)).join()).join('L')}Z`).join('')}"/>` : ''; return;
    }
    const h = this.handles(b);
    this.gSel.innerHTML = `<rect class="sel" x="${b.x0}" y="${b.y0}" width="${b.x1 - b.x0}" height="${b.y1 - b.y0}"/><line class="sel" x1="${h.rot[0]}" y1="${b.y0}" x2="${h.rot[0]}" y2="${h.rot[1]}"/>${h.corners.map(([x, y]) => `<rect class="h" x="${x - 5}" y="${y - 5}" width="10" height="10"/>`).join('')}<circle class="h" cx="${h.rot[0]}" cy="${h.rot[1]}" r="6"/>`;
    const W = this.viewer.scroller.clientWidth, H = this.viewer.scroller.clientHeight;
    bar.style.left = `${Math.max(4, Math.min(W - bar.offsetWidth - 4, b.x0))}px`; bar.style.top = `${b.y1 + 52 < H ? b.y1 + 12 : Math.max(4, b.y0 - 84)}px`;
  }

  // ---------- Lineal ----------
  toggleRuler(kind) {
    const s = this.viewer.scroller;
    if (this.ruler?.kind === kind) this.ruler = null;
    else this.ruler = R.createRuler({ kind, x: this.ruler?.x ?? s.clientWidth / 2, y: this.ruler?.y ?? s.clientHeight / 2, angle: this.ruler?.angle ?? 0, length: Math.min(kind === 'ruler' ? 720 : 520, s.clientWidth * 0.8) });
    this.drawRuler();
  }
  turnRuler(d) { if (this.ruler) { this.ruler = { ...this.ruler, angle: R.normalizeAngle(Math.round((this.ruler.angle + d) * 10) / 10) }; this.drawRuler(); } }
  handlePos() { const r = this.ruler, a = (r.angle * Math.PI) / 180, [u, v] = r.kind === 'ruler' ? [r.length / 2 - 26, 8] : [0, -r.length / 2 + 46]; return [r.x + Math.cos(a) * u - Math.sin(a) * v, r.y + Math.sin(a) * u + Math.cos(a) * v]; }
  onHandle(x, y) { const h = this.handlePos(); return Math.hypot(h[0] - x, h[1] - y) < 15; }
  rulerDrag(x, y) {
    const r0 = this.ruler; if (!r0) return null;
    if (this.onHandle(x, y)) { const a0 = Math.atan2(y - r0.y, x - r0.x); return { move: (_e, a, b) => { this.ruler = { ...r0, angle: R.snapAngle(r0.angle + ((Math.atan2(b - r0.y, a - r0.x) - a0) * 180) / Math.PI, 15, 1.5) }; this.drawRuler(); } }; }
    if (!R.contains(r0, x, y)) return null;
    return { move: (_e, a, b) => { this.ruler = { ...r0, x: r0.x + a - x, y: r0.y + b - y }; this.drawRuler(); } };
  }
  drawRuler() {
    const r = this.ruler; if (!r) { this.gRuler.innerHTML = ''; return; }
    const mm = (this.viewer.zoom * 96) / 25.4, l = r.length / 2, ang = `${R.readableAngle(r.angle).toFixed(1).replace('.', ',')}°`, tri = r.kind === 'setsquare';
    let t = ''; const step = mm < 2.2 ? (mm < 0.7 ? 10 : 5) : 1, edge = tri ? 0 : -r.breadth / 2;
    const tick = (x, len, lab) => {
      t += `<path class="tick" d="M${x} ${edge}v${tri ? -len : len}${tri ? '' : `M${x} ${r.breadth / 2}v${-len}`}"/>`;
      if (lab !== undefined) t += `<text x="${x}" y="${tri ? edge - len - 3 : edge + len + 11}">${lab}</text>`;
    };
    const labelEvery = mm * 10 < 22 ? 5 : 1;
    if (tri) for (let i = 0; i * mm < l - 12; i += step) for (const sgn of i ? [1, -1] : [1]) tick(sgn * i * mm, i % 10 ? (i % 5 ? 5 : 8) : 12, i % 10 === 0 && (i / 10) % labelEvery === 0 ? i / 10 : undefined);
    else for (let i = 0; i * mm < r.length - 12; i += step) tick(-l + 6 + i * mm, i % 10 ? (i % 5 ? 6 : 10) : 14, i % 10 === 0 && (i / 10) % labelEvery === 0 ? i / 10 : undefined);
    if (tri) { // Winkelmesser: Gradbogen um den Nullpunkt der Hypotenuse
      const q = l * 0.6; t += `<path class="tick" fill="none" d="M${-q} 0A${q} ${q} 0 0 1 ${q} 0"/>`;
      for (let d = 5; d < 180; d += 5) { const c = Math.cos((d * Math.PI) / 180), s = -Math.sin((d * Math.PI) / 180), k = d % 10 ? q - 5 : q - 10; t += `<path class="tick" d="M${c * q} ${s * q}L${c * k} ${s * k}"/>`; if (d % 30 === 0) t += `<text x="${c * (q + 11)}" y="${s * (q + 11) + 4}">${d}</text>`; }
    }
    const poly = R.localPolygon(r).map((p) => p.join()).join(' '), hx = tri ? 0 : l - 26, hy = tri ? -l + 46 : 8, ay = tri ? -l * 0.28 : 14;
    const flip = r.angle > 90 && r.angle < 270 ? `rotate(180 0 ${ay - 6})` : '';
    this.gRuler.innerHTML = `<g transform="translate(${r.x} ${r.y}) rotate(${r.angle})"><polygon class="body" points="${poly}"/>${t}<text class="ang" transform="${flip}" y="${ay}">${ang}</text><circle class="rot" cx="${hx}" cy="${hy}" r="10"/><path d="M${hx - 4} ${hy + 2}a4.5 4.5 0 118 0" fill="none" stroke="#fff" stroke-width="2"/></g>`;
  }
  setFindHits(hits) { this.findHits = hits; this.drawFind(); }
  drawFind() {
    const f = this.findHits; if (!f?.hits?.length) { this.gFind.innerHTML = ''; return; }
    const vis = new Map(this.viewer.visible.map((p) => [p.id, this.viewer.matrix(p)])), parts = [];
    f.hits.forEach((h, i) => {
      const m = vis.get(h.pageId); if (!m) return;
      const d = h.quads.map((q) => `M${q.map((c) => apply(m, ...c).map((v) => v.toFixed(1)).join()).join('L')}Z`).join('');
      if (d) parts.push(`<path class="fhit${i === f.index ? ' cur' : ''}" d="${d}"/>`);
    });
    this.gFind.innerHTML = parts.join('');
  }
  refresh() { this.drawFind(); this.drawSelection(); if (this.ruler && this.rulerZoom !== this.viewer.zoom) { this.rulerZoom = this.viewer.zoom; this.drawRuler(); } }
}
