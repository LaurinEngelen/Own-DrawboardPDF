import { normRot, translation } from './geometry.js';
import { transformAnnotation } from './annotations.js';
import { cloneAnnotations } from './lasso.js';
/**
 * Seite (immutable): {id, kind:'pdf', srcId, srcIndex, width, height, rotation, annots}
 *               oder {id, kind:'blank', template, width, height, rotation, annots}
 * optional margins {top,right,bottom,left}: angefügter Rand in pt (unrotiert), in width/height bereits enthalten.
 * width/height unrotiert in pt; rotation = absolute Seitenrotation. Alle Operationen liefern neue Arrays → Undo durch Snapshots.
 */
let n = 0;
const pid = () => `p${Date.now().toString(36)}${(n++).toString(36)}`;
export const TEMPLATES = { blank: 'Leer', lined: 'Liniert', grid: 'Kariert', dotted: 'Gepunktet' };
export const A4 = { width: 595.28, height: 841.89 };

export const pdfPage = (srcId, srcIndex, info) => ({ id: pid(), kind: 'pdf', srcId, srcIndex, width: info.width, height: info.height, rotation: normRot(info.rotation || 0), annots: info.annots || [] });
export function blankPage(template = 'blank', size = A4) {
  if (!Object.hasOwn(TEMPLATES, template)) throw new Error(`Unbekannte Vorlage: ${template}`);
  return { id: pid(), kind: 'blank', template, width: size.width, height: size.height, rotation: 0, annots: [] };
}
export function insertPages(pages, index, added) {
  const i = Math.max(0, Math.min(pages.length, index));
  return [...pages.slice(0, i), ...added, ...pages.slice(i)];
}
export function deletePages(pages, ids) {
  const set = new Set(ids), out = pages.filter((p) => !set.has(p.id));
  if (!out.length) throw new Error('Mindestens eine Seite muss erhalten bleiben.');
  return out;
}
export function rotatePages(pages, ids, delta) {
  const set = new Set(ids);
  return pages.map((p) => (set.has(p.id) ? { ...p, rotation: normRot(p.rotation + delta) } : p));
}
/** Verschiebt die Seiten vor die Position `target` (Index in der bisherigen Reihenfolge); relative Ordnung bleibt. */
export function movePages(pages, ids, target) {
  const set = new Set(ids);
  return [...pages.slice(0, target).filter((p) => !set.has(p.id)), ...pages.filter((p) => set.has(p.id)), ...pages.slice(target).filter((p) => !set.has(p.id))];
}
const cloneOcr = (ocr) => (Array.isArray(ocr) ? ocr.map((w) => ({ ...w })) : undefined);
export function duplicatePages(pages, ids) {
  const set = new Set(ids);
  return pages.flatMap((p) => (set.has(p.id) ? [p, { ...p, id: pid(), annots: cloneAnnotations(p.annots), ...(p.ocr ? { ocr: cloneOcr(p.ocr) } : {}) }] : [p]));
}
/** Eigenständige Kopie einer Seite (neue IDs), z. B. für die Seiten-Zwischenablage. */
export const clonePage = (p) => ({ ...p, id: pid(), annots: cloneAnnotations(p.annots), ...(p.ocr ? { ocr: cloneOcr(p.ocr) } : {}) });

const SIDES = ['top', 'right', 'bottom', 'left'], MAX_PT = 14400; // Obergrenze der PDF-Spezifikation
/**
 * Erweitert die Seitenränder. add {top,right,bottom,left} in pt aus Sicht der *angezeigten* (gedrehten) Seite.
 * Inhalt und Anmerkungen bleiben zueinander an Ort und Stelle.
 */
export function extendMargins(pages, ids, add) {
  const v = SIDES.map((s) => +(add[s] ?? 0));
  if (!v.every((x) => Number.isFinite(x) && x >= 0)) throw new Error('Ränder müssen Zahlen ab 0 sein.');
  if (!v.some((x) => x > 0)) return pages;
  const set = new Set(ids);
  return pages.map((p) => {
    if (!set.has(p.id)) return p;
    const k = normRot(p.rotation) / 90, [top, right, bottom, left] = v.map((_, i) => v[(i + k) % 4]), m = pageMargins(p);
    const width = p.width + left + right, height = p.height + top + bottom;
    if (width > MAX_PT || height > MAX_PT) throw new Error('Die Seite würde größer als im PDF-Format erlaubt (5,08 m).');
    return {
      ...p, width, height, margins: { top: m.top + top, right: m.right + right, bottom: m.bottom + bottom, left: m.left + left },
      annots: left || top ? p.annots.map((a) => transformAnnotation(a, translation(left, top))) : p.annots,
      ...(p.ocr?.length && (left || top) ? { ocr: p.ocr.map((w) => ({ ...w, x: w.x + left, y: w.y + top })) } : {}),
    };
  });
}
export const pageMargins = (p) => p.margins ?? { top: 0, right: 0, bottom: 0, left: 0 };
/** Größe des ursprünglichen Seiteninhalts ohne angefügte Ränder (unrotiert). */
export const contentSize = (p) => { const m = pageMargins(p); return { width: p.width - m.left - m.right, height: p.height - m.top - m.bottom, rotation: p.rotation }; };

export const updatePage = (pages, id, patch) => pages.map((p) => (p.id === id ? { ...p, ...patch } : p));

/** "1-3, 5, 8-" → nullbasierte Indizes (Reihenfolge und Dopplungen wie eingegeben). */
export function parseRanges(text, count) {
  const out = [];
  for (const part of text.split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(part);
    if (!m || (!m[1] && !m[3])) throw new Error(`Ungültiger Bereich: „${part}“`);
    const from = m[1] ? +m[1] : 1, to = m[2] ? (m[3] ? +m[3] : count) : from;
    if (from < 1 || to > count || from > to) throw new Error(`Bereich „${part}“ liegt außerhalb von 1–${count}`);
    for (let i = from; i <= to; i++) out.push(i - 1);
  }
  if (!out.length) throw new Error('Kein Seitenbereich angegeben.');
  return out;
}
/** Linien/Punkte einer Notizvorlage; gemeinsam genutzt von Anzeige und PDF-Export. */
export function templateGeometry(template, w, h, ox = 0, oy = 0) {
  const mm = 72 / 25.4, lines = [], dots = [], g = 5 * mm;
  // (ox, oy): oben/links angefügter Rand – das Raster wächst mit, ohne sich unter vorhandenen Notizen zu verschieben
  const x0 = g + ox - Math.floor(ox / g) * g, y0 = g + oy - Math.floor(oy / g) * g, l0 = 25 * mm + oy - Math.floor(oy / (8 * mm)) * 8 * mm;
  if (template === 'lined') for (let y = l0; y < h - 10 * mm; y += 8 * mm) lines.push([12 * mm, y, w - 12 * mm, y]);
  if (template === 'grid') {
    for (let x = x0; x < w; x += g) lines.push([x, 0, x, h]);
    for (let y = y0; y < h; y += g) lines.push([0, y, w, y]);
  }
  if (template === 'dotted') for (let y = y0; y < h; y += g) for (let x = x0; x < w; x += g) dots.push([x, y]);
  return { lines, dots, color: '#b9c6d6', lineWidth: 0.5, dotSize: 1.2 };
}
