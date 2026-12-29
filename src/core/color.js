export const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
/** Helligkeit invertieren, Farbton behalten (wie invert + hue-rotate 180°). Nur Anzeige – gespeichert wird die Originalfarbe. */
export function darkColor(hex) {
  const [r, g, b] = hexToRgb(hex), k = 255 - (Math.max(r, g, b) + Math.min(r, g, b));
  return toHex([r + k, g + k, b + k]);
}
/**
 * Lesemodus: kehrt in RGBA-Daten die Helligkeit um (Farbton bleibt) und lässt Pixel innerhalb der konvexen `quads`
 * (Gerätepixel) unverändert. Arbeitet in-place auf Streifen, braucht also keinen zweiten Seiten-Canvas.
 */
export function invertPixels(data, width, y0, quads = []) {
  const rows = data.length / 4 / width;
  for (let r = 0; r < rows; r++) {
    const y = y0 + r + 0.5, spans = [];
    for (const q of quads) {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < q.length; i++) {
        const [ax, ay] = q[i], [bx, by] = q[(i + 1) % q.length];
        if ((ay <= y) !== (by <= y)) { const x = ax + ((y - ay) * (bx - ax)) / (by - ay); if (x < lo) lo = x; if (x > hi) hi = x; }
      }
      if (lo < hi) spans.push([Math.max(0, Math.round(lo)), Math.min(width, Math.round(hi))]);
    }
    spans.sort((a, b) => a[0] - b[0]); spans.push([width, width]);
    let x = 0;
    for (const [from, to] of spans) {
      for (let i = (r * width + x) * 4, end = (r * width + from) * 4; i < end; i += 4) {
        const R = data[i], G = data[i + 1], B = data[i + 2];
        const k = 255 - (R > G ? (R > B ? R : B) : G > B ? G : B) - (R < G ? (R < B ? R : B) : G < B ? G : B);
        data[i] = R + k; data[i + 1] = G + k; data[i + 2] = B + k;
      }
      if (to > x) x = to;
    }
  }
}
