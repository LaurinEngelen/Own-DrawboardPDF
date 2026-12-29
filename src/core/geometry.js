// Affine Matrizen als [a,b,c,d,e,f]:  X = a*x + c*y + e,  Y = b*x + d*y + f  (wie Canvas/PDF).
// Annotationen liegen im *unrotierten* Seitenraum: Punkt (pt), Ursprung links oben, y nach unten.
export const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Verkettung: erst n, dann m. */
export function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) throw new Error('Matrix nicht invertierbar');
  return [
    m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const translation = (dx, dy) => [1, 0, 0, 1, dx, dy];
export const scaling = (s, ox = 0, oy = 0) => [s, 0, 0, s, ox - s * ox, oy - s * oy];
export function rotationMatrix(rad, ox = 0, oy = 0) {
  const c = Math.cos(rad), s = Math.sin(rad);
  return [c, s, -s, c, ox - c * ox + s * oy, oy - s * ox - c * oy];
}
export const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

export const normRot = (deg) => (((Math.round(deg / 90) * 90) % 360) + 360) % 360;

/** Unrotierter Seitenraum -> angezeigter (im Uhrzeigersinn rotierter) Raum. */
export function pageToDisplay(rotation, w, h, scale = 1) {
  const s = scale;
  switch (normRot(rotation)) {
    case 90: return [0, s, -s, 0, h * s, 0];
    case 180: return [-s, 0, 0, -s, w * s, h * s];
    case 270: return [0, -s, s, 0, 0, w * s];
    default: return [s, 0, 0, s, 0, 0];
  }
}
export function displaySize(page) {
  return normRot(page.rotation) % 180 === 0
    ? { width: page.width, height: page.height }
    : { width: page.height, height: page.width };
}

// Rechtecke: {x0,y0,x1,y1}
export function bboxOf(points, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}
export function unionBox(a, b) {
  if (!a) return b; if (!b) return a;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}
export const intersects = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
export const boxCorners = (b) => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];

export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Projektion auf Strecke a-b; t in [0,1]. */
export function projectOnSegment(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2)) : 0;
  const px = a[0] + t * dx, py = a[1] + t * dy;
  return { x: px, y: py, t, dist: Math.hypot(x - px, y - py) };
}
/** Gleichmäßiges Abtasten einer Polylinie (max. n Punkte). */
export function resample(points, n = 64) {
  if (points.length < 2) return points.map((p) => [p[0], p[1]]);
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  if (!total) return [[points[0][0], points[0][1]]];
  const out = [], step = total / (n - 1);
  let next = 0, acc = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (len && next <= acc + len + 1e-9 && out.length < n) {
      const t = (next - acc) / len;
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      next += step;
    }
    acc += len;
  }
  return out;
}
