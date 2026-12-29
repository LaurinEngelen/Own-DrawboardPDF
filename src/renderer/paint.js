import { arrowHead, ASCENT, hasUniformWidth, LINE_HEIGHT, outline, strokeSegments, textCorners, textPad } from '../core/annotations.js';
import { darkColor } from '../core/color.js';
import { pageMargins, templateGeometry } from '../core/pages.js';

export const FONT = 'Helvetica, Arial, "Liberation Sans", sans-serif';
/** Kurzform für canvas.font bzw. CSS `font` (inkl. fett/kursiv). */
export const fontOf = (ann, px = ann.size, line = '') => `${ann.italic ? 'italic ' : ''}${ann.bold ? 'bold ' : ''}${px}px${line} ${FONT}`;

/** Dekodierte Bilder der Bild-Anmerkungen. Fehlt eines, wird es nachgeladen und `images.onReady` löst ein Neuzeichnen aus. */
export const images = {
  map: new Map(), onReady: () => {},
  get(data) {
    if (!this.map.has(data)) { this.map.set(data, null); this.load(data).then(() => this.onReady(), () => {}); }
    return this.map.get(data);
  },
  async load(data) {
    const img = new Image(); img.src = data; await img.decode(); const bmp = await createImageBitmap(img);
    if (this.map.get(data)) bmp.close(); else this.map.set(data, bmp);
  },
  clear() { for (const b of this.map.values()) b?.close(); this.map.clear(); },
};
const tint = (c, dark) => (dark ? darkColor(c) : c);

export function drawSegment(ctx, s) {
  ctx.lineWidth = s.width; ctx.beginPath(); ctx.moveTo(...s.from); ctx.quadraticCurveTo(...s.ctrl, ...s.to); ctx.stroke();
}
export function drawAnnotation(ctx, ann, dark) {
  ctx.save();
  ctx.globalAlpha = ann.opacity; ctx.strokeStyle = ctx.fillStyle = tint(ann.color, dark);
  ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = ann.width;
  if (ann.type === 'image') {
    const [tl, tr, , bl] = ann.points, bmp = images.get(ann.data);
    if (bmp) { ctx.transform(tr[0] - tl[0], tr[1] - tl[1], bl[0] - tl[0], bl[1] - tl[1], ...tl); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bmp, 0, 0, 1, 1); }
  } else if (ann.type === 'text') {
    if (ann.bg) {
      ctx.globalAlpha = ann.opacity * (ann.bgOpacity ?? 1); ctx.fillStyle = tint(ann.bg, dark); ctx.beginPath();
      textCorners(ann, textPad(ann)).forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.fill(); ctx.globalAlpha = ann.opacity; ctx.fillStyle = tint(ann.color, dark);
    }
    ctx.translate(...ann.points[0]); ctx.rotate(ann.angle || 0); ctx.font = fontOf(ann); ctx.textBaseline = 'alphabetic';
    ann.text.split('\n').forEach((l, i) => ctx.fillText(l, 0, (ASCENT + i * LINE_HEIGHT) * ann.size));
  } else if (ann.type === 'stroke') {
    const segs = strokeSegments(ann.points, ann.width);
    if (ann.opacity < 1 || hasUniformWidth(ann.points)) {
      ctx.lineWidth = ann.opacity < 1 ? ann.width : segs[0].width;
      ctx.beginPath(); ctx.moveTo(...segs[0].from); for (const s of segs) ctx.quadraticCurveTo(...s.ctrl, ...s.to); ctx.stroke();
    } else for (const s of segs) drawSegment(ctx, s);
  } else {
    const path = (pts, close) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); if (close) ctx.closePath(); ctx.stroke(); };
    path(outline(ann), ann.type === 'rect' || ann.type === 'ellipse');
    if (ann.type === 'arrow') path(arrowHead(ann.points, ann.width));
  }
  ctx.restore();
}
export function drawTemplate(ctx, page, dark) {
  const g = templateGeometry(page.template, page.width, page.height, pageMargins(page).left, pageMargins(page).top);
  ctx.fillStyle = dark ? '#000' : '#fff'; ctx.fillRect(0, 0, page.width, page.height);
  ctx.strokeStyle = ctx.fillStyle = dark ? '#3b4656' : g.color; ctx.lineWidth = g.lineWidth;
  ctx.beginPath(); for (const [a, b, c, d] of g.lines) { ctx.moveTo(a, b); ctx.lineTo(c, d); } ctx.stroke();
  for (const [x, y] of g.dots) { ctx.beginPath(); ctx.arc(x, y, g.dotSize / 2, 0, 7); ctx.fill(); }
}
export function measureText(text, style) {
  const { size } = style;
  const ctx = measureText.ctx ??= new OffscreenCanvas(1, 1).getContext('2d');
  ctx.font = fontOf(style);
  const lines = text.split('\n');
  return { boxW: Math.max(4, ...lines.map((l) => ctx.measureText(l).width)), boxH: lines.length * LINE_HEIGHT * size };
}
