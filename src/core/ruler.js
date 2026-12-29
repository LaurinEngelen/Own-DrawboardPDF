import { pointInPolygon, projectOnSegment } from './geometry.js';

/** Lineal/Geodreieck liegen im Bildschirmraum (wie das Windows-Ink-Lineal): Seiten scrollen darunter weg. */
export const createRuler = (o = {}) => ({ kind: 'ruler', x: 400, y: 300, angle: 0, length: 640, breadth: 76, ...o });
const rad = (d) => (d * Math.PI) / 180;

/** Polygon in lokalen Koordinaten; Kante 0→1 ist die Skalenkante. Geodreieck: Hypotenuse = Skalenkante, Winkel 45/45/90. */
export function localPolygon(r) {
  const l = r.length / 2, b = r.breadth / 2;
  return r.kind === 'setsquare' ? [[-l, 0], [l, 0], [0, -l]] : [[-l, -b], [l, -b], [l, b], [-l, b]];
}
export function worldPolygon(r) {
  const c = Math.cos(rad(r.angle)), s = Math.sin(rad(r.angle));
  return localPolygon(r).map(([x, y]) => [r.x + c * x - s * y, r.y + s * x + c * y]);
}
export function edges(r) {
  const p = worldPolygon(r);
  // Beim Lineal nur die Längskanten, beim Geodreieck alle drei.
  return r.kind === 'setsquare' ? [[p[0], p[1]], [p[1], p[2]], [p[2], p[0]]] : [[p[0], p[1]], [p[2], p[3]]];
}
export const contains = (r, x, y) => pointInPolygon(x, y, worldPolygon(r));

/** Nächste Kante innerhalb `threshold` px oder null. */
export function findSnapEdge(r, x, y, threshold = 14) {
  let best = null;
  edges(r).forEach((e, index) => {
    const pr = projectOnSegment(x, y, e[0], e[1]);
    if (pr.dist <= threshold && (!best || pr.dist < best.dist)) best = { index, dist: pr.dist };
  });
  return best && best.index;
}
/** Punkt auf Kante projizieren, um `offset` (halbe Strichbreite) nach außen versetzt – wie eine echte Stiftspitze am Lineal. */
export function snapToEdge(r, index, x, y, offset = 0) {
  const [a, b] = edges(r)[index], pr = projectOnSegment(x, y, a, b);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
  const poly = worldPolygon(r), cx = poly.reduce((s, p) => s + p[0], 0) / poly.length, cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  if ((cx - a[0]) * nx + (cy - a[1]) * ny > 0) { nx = -nx; ny = -ny; }
  return [pr.x + nx * offset, pr.y + ny * offset];
}
export const normalizeAngle = (deg) => ((deg % 360) + 360) % 360;
/** Rastet innerhalb ±tol auf Vielfache von step ein. */
export function snapAngle(deg, step = 15, tol = 2) {
  const n = Math.round(deg / step) * step;
  return normalizeAngle(Math.abs(deg - n) <= tol ? n : deg);
}
/** Anzeige wie am Winkelmesser: 0 ≤ α < 180, gegen den Uhrzeigersinn, auf 0,1° gerundet. */
export function readableAngle(deg) {
  const a = Math.round((((-deg % 180) + 180) % 180) * 10) / 10;
  return a >= 180 ? 0 : a;
}
export const lineAngle = (a, b) => readableAngle((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI);
/** Endpunkt einer Linie auf Winkelraster zwingen (Shift). */
export function constrainLine(a, b, step = 15) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = rad(Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI / step) * step);
  return [a[0] + len * Math.cos(ang), a[1] + len * Math.sin(ang)];
}
