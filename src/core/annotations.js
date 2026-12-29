import { apply, bboxOf, pointInPolygon, projectOnSegment, scaleOf, unionBox } from './geometry.js';

/**
 * Annotation (immutable):
 *  stroke  points [[x,y,druck]...]          highlighter = {type:'stroke', opacity<1}
 *  line / arrow  2 Punkte    rect  4 Eckpunkte    ellipse  [Mitte, Mitte+u, Mitte+v]
 *  text    points [[x,y]] (links oben), text, size, angle(rad), boxW, boxH, optional bold, italic, bg (#hex), bgOpacity
 *  image   4 Eckpunkte (oben links, im Uhrzeigersinn), data (data:-URL, PNG/JPEG)
 * Durch die Punktdarstellung ist jede affine Transformation für alle Typen identisch.
 */
let counter = 0;
export const newId = () => `a${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const LINE_HEIGHT = 1.25, ASCENT = 0.95;

export function createAnnotation(props) {
  return { id: newId(), color: '#000000', width: 2, opacity: 1, ...props };
}
export const rectPoints = (a, b) => [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
export const ellipsePoints = (a, b) => {
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
  return [[cx, cy], [b[0], cy], [cx, b[1]]];
};

export const DEFAULT_TEXT = { color: '#000000', size: 14, bold: false, italic: false, bg: null, bgOpacity: 1 };
const HEX = /^#[0-9a-f]{6}$/i;
/** Ändert Texteigenschaften mit Bereichsprüfung; Standardwerte werden weggelassen, damit gespeicherte Daten schlank bleiben. */
export function applyTextStyle(ann, patch) {
  const s = { ...DEFAULT_TEXT, ...ann, ...patch }, out = { ...ann };
  out.size = Number.isFinite(+s.size) && +s.size > 0 ? Math.max(4, Math.min(200, Math.round(+s.size * 10) / 10)) : (ann.size ?? DEFAULT_TEXT.size);
  out.color = HEX.test(s.color) ? s.color : (ann.color ?? DEFAULT_TEXT.color);
  for (const k of ['bold', 'italic', 'bg', 'bgOpacity']) delete out[k];
  if (s.bold) out.bold = true; if (s.italic) out.italic = true;
  if (HEX.test(s.bg ?? '')) { out.bg = s.bg; const o = Number.isFinite(+s.bgOpacity) ? Math.max(0.05, Math.min(1, +s.bgOpacity)) : 1; if (o < 1) out.bgOpacity = o; }
  return out;
}
/** Innenabstand des Texthintergrunds in pt. */
export const textPad = (ann) => (ann.bg ? ann.size * 0.25 : 0);

export const pressureWidth = (width, p) => width * (0.4 + 1.2 * (p ?? 0.5));

/** Ein geglättetes Segment i (Mittelpunkt-Bézier). Live-Zeichnen, Redraw und Export teilen sich diese Geometrie. */
export function strokeSegment(points, i, width) {
  const p = points[i], a = points[i - 1], z = points[i - 2];
  const mid = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
  const from = z ? mid(z, a) : [a[0], a[1]];
  return { from, ctrl: [a[0], a[1]], to: mid(a, p), width: pressureWidth(width, ((a[2] ?? 0.5) + (p[2] ?? 0.5)) / 2) };
}
export function strokeSegments(points, width) {
  if (points.length === 1) {
    const p = [points[0][0], points[0][1]];
    return [{ from: p, ctrl: p, to: p, width: pressureWidth(width, points[0][2]) }];
  }
  const out = [];
  for (let i = 1; i < points.length; i++) out.push(strokeSegment(points, i, width));
  const last = points[points.length - 1], end = [last[0], last[1]], prev = out[out.length - 1];
  out.push({ from: prev.to, ctrl: end, to: end, width: pressureWidth(width, last[2]) });
  return out;
}
export const hasUniformWidth = (points) => points.every((p) => Math.abs((p[2] ?? 0.5) - (points[0][2] ?? 0.5)) < 0.01);

export function arrowHead([a, b], width) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), len = 6 + width * 3;
  const wing = (d) => [b[0] - len * Math.cos(ang + d), b[1] - len * Math.sin(ang + d)];
  return [wing(0.45), [b[0], b[1]], wing(-0.45)];
}
export function textCorners(ann, pad = 0) {
  const [x, y] = ann.points[0], c = Math.cos(ann.angle || 0), s = Math.sin(ann.angle || 0);
  const at = (u, v) => [x + c * u - s * v, y + s * u + c * v];
  return [at(-pad, -pad), at(ann.boxW + pad, -pad), at(ann.boxW + pad, ann.boxH + pad), at(-pad, ann.boxH + pad)];
}
/** Umriss als Polylinie (für Hit-Test und Lasso). */
export function outline(ann) {
  switch (ann.type) {
    case 'rect': case 'image': return [...ann.points, ann.points[0]];
    case 'ellipse': {
      const [c, u, v] = ann.points, out = [];
      for (let i = 0; i <= 48; i++) {
        const t = (i / 48) * 2 * Math.PI, k = Math.cos(t), l = Math.sin(t);
        out.push([c[0] + k * (u[0] - c[0]) + l * (v[0] - c[0]), c[1] + k * (u[1] - c[1]) + l * (v[1] - c[1])]);
      }
      return out;
    }
    case 'text': { const c = textCorners(ann, textPad(ann)); return [...c, c[0]]; }
    default: return ann.points;
  }
}
const bboxCache = new WeakMap();
export function annotationBBox(ann) {
  let b = bboxCache.get(ann);
  if (!b) {
    const pts = ann.type === 'arrow' ? [...ann.points, ...arrowHead(ann.points, ann.width)] : outline(ann);
    const maxP = ann.type === 'stroke' ? Math.max(...ann.points.slice(0, 5000).map((p) => p[2] ?? 0.5), 0.5) : 0.5;
    b = bboxOf(pts, ann.type === 'text' || ann.type === 'image' ? 1 : pressureWidth(ann.width, maxP) / 2 + 1);
    bboxCache.set(ann, b);
  }
  return b;
}
export function hitTest(ann, x, y, radius = 3) {
  const b = annotationBBox(ann);
  if (x < b.x0 - radius || x > b.x1 + radius || y < b.y0 - radius || y > b.y1 + radius) return false;
  if (ann.type === 'text') return pointInPolygon(x, y, textCorners(ann, textPad(ann)));
  if (ann.type === 'image') return pointInPolygon(x, y, ann.points);
  const pts = outline(ann), r = radius + ann.width / 2;
  if (pts.length === 1) return Math.hypot(pts[0][0] - x, pts[0][1] - y) <= r;
  for (let i = 1; i < pts.length; i++) if (projectOnSegment(x, y, pts[i - 1], pts[i]).dist <= r) return true;
  return false;
}
export function transformAnnotation(ann, m) {
  const s = scaleOf(m);
  const out = {
    ...ann, width: ann.width * s,
    points: ann.points.map((p) => { const q = apply(m, p[0], p[1]); return p.length > 2 ? [q[0], q[1], p[2]] : q; }),
  };
  if (ann.type === 'text') {
    out.size = ann.size * s; out.boxW = ann.boxW * s; out.boxH = ann.boxH * s;
    out.angle = (ann.angle || 0) + Math.atan2(m[1], m[0]);
  }
  return out;
}
const TYPES = { stroke: 1, line: 2, arrow: 2, rect: 4, ellipse: 3, text: 1, image: 4 };
export const IMAGE_DATA = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
/** Prüft Daten aus fremden Dateien, bevor sie ins Modell gelangen. */
export function sanitizeAnnotation(raw) {
  if (!raw || typeof raw !== 'object' || !Object.hasOwn(TYPES, raw.type) || !Array.isArray(raw.points)) return null;
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (raw.points.length < TYPES[raw.type] || !raw.points.every((p) => Array.isArray(p) && p.length >= 2 && p.every(num))) return null;
  if (!/^#[0-9a-f]{6}$/i.test(raw.color) || !num(raw.width) || !num(raw.opacity)) return null;
  const a = { id: newId(), type: raw.type, points: raw.points, color: raw.color, width: raw.width, opacity: Math.min(1, Math.max(0.05, raw.opacity)) };
  if (raw.type === 'text') {
    if (typeof raw.text !== 'string' || ![raw.size, raw.boxW, raw.boxH].every(num)) return null;
    Object.assign(a, { text: raw.text, size: raw.size, boxW: raw.boxW, boxH: raw.boxH, angle: num(raw.angle) ? raw.angle : 0 });
    const { bold, italic, bg, bgOpacity } = applyTextStyle({}, { bold: raw.bold === true, italic: raw.italic === true, bg: raw.bg, bgOpacity: raw.bgOpacity });
    if (bold) a.bold = true; if (italic) a.italic = true; if (bg) a.bg = bg; if (bgOpacity) a.bgOpacity = bgOpacity;
  }
  if (raw.type === 'image') { if (typeof raw.data !== 'string' || !IMAGE_DATA.test(raw.data)) return null; a.data = raw.data; }
  return a;
}

/** Kleinste nötige Neuzeichnung zwischen zwei Listen: {append:[…]} oder {dirty:bbox} oder null (identisch). */
export function diffAnnotations(oldList, newList) {
  if (oldList === newList) return null;
  if (newList.length >= oldList.length && oldList.every((a, i) => a === newList[i])) {
    return newList.length === oldList.length ? null : { append: newList.slice(oldList.length) };
  }
  const o = new Set(oldList), n = new Set(newList);
  const changed = [...oldList.filter((a) => !n.has(a)), ...newList.filter((a) => !o.has(a))];
  return changed.length ? { dirty: changed.reduce((b, a) => unionBox(b, annotationBBox(a)), null) } : { dirty: { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 } };
}
