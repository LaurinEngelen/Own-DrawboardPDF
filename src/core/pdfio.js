import {
  PDFDocument, PDFName, PDFArray, PDFDict, PDFRef, PDFStream, PDFRawStream, PDFNumber, PDFHexString, PDFString, StandardFonts, degrees,
} from 'pdf-lib';
import { annotationBBox, arrowHead, ASCENT, hasUniformWidth, LINE_HEIGHT, outline, sanitizeAnnotation, strokeSegments, textCorners, textPad } from './annotations.js';
import { hexToRgb } from './color.js';
import { normRot } from './geometry.js';
import { pageMargins, templateGeometry } from './pages.js';

const N = PDFName.of;
const DATA_KEY = N('PDFAnnotatorData'); // privater Schlüssel: verlustfreies Weiterbearbeiten nach dem Speichern
const IMAGE_KEY = N('PDFAnnotatorImage'); // Originalbild einer Bild-Anmerkung
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'].map(N);
const f = (v) => (Math.round(v * 1000) / 1000).toString();

/** Sichtbarer Bereich = CropBox ∩ MediaBox (wie pdf.js). */
function visibleBox(page) {
  const m = page.getMediaBox(), c = page.getCropBox();
  const x = Math.max(m.x, c.x), y = Math.max(m.y, c.y);
  const width = Math.min(m.x + m.width, c.x + c.width) - x, height = Math.min(m.y + m.height, c.y + c.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : m;
}
async function load(bytes) {
  try { return await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: 1500 }); } catch (e) {
    if (/encrypted/i.test(e.message)) throw new Error('Das PDF ist verschlüsselt/passwortgeschützt und kann nicht bearbeitet werden.');
    throw new Error(`PDF kann nicht gelesen werden: ${e.message}`);
  }
}

const toBase64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function parseAnnotation(dict, raw) {
  const a = JSON.parse(raw.decodeText());
  if (a?.type === 'image') {
    const s = dict.lookup(IMAGE_KEY); if (!(s instanceof PDFRawStream)) return null;
    a.data = `data:image/${s.contents[0] === 0xff ? 'jpeg' : 'png'};base64,${toBase64(s.contents)}`;
  }
  return sanitizeAnnotation(a);
}

/** Liest Seiteninfos und eigene Annotationen; diese werden aus den Render-Bytes entfernt (sonst doppelt sichtbar). */
export async function readPdf(bytes) {
  const doc = await load(bytes);
  let stripped = false;
  const pages = doc.getPages().map((page) => {
    const box = visibleBox(page), annots = [], arr = page.node.lookupMaybe(N('Annots'), PDFArray);
    if (arr) {
      for (let i = arr.size() - 1; i >= 0; i--) {
        const d = arr.lookup(i), raw = d instanceof PDFDict ? d.lookup(DATA_KEY) : null;
        if (!(raw instanceof PDFHexString || raw instanceof PDFString)) continue;
        let a = null;
        try { a = parseAnnotation(d, raw); } catch { /* fremde/defekte Daten: Annotation unangetastet lassen */ }
        if (!a) continue;
        annots.unshift(a); arr.remove(i); stripped = true;
      }
    }
    return { width: box.width, height: box.height, rotation: normRot(page.getRotation().angle), annots };
  });
  if (stripped) { collectGarbage(doc); bytes = await doc.save({ updateFieldAppearances: false, objectsPerTick: 1500 }); }
  return { bytes, pages };
}

/** Zeichenoperatoren einer Annotation; (x,y) links oben → PDF-Raum über box. */
function appearance(ann, box, font) {
  const X = (p) => `${f(box.x + p[0])} ${f(box.y + box.height - p[1])}`;
  const rgb = hexToRgb(ann.color).map((v) => f(v / 255)).join(' ');
  const poly = (pts) => pts.map((p, i) => `${X(p)} ${i ? 'l' : 'm'}`).join('\n');
  const head = `/GS gs ${rgb} RG ${rgb} rg 1 J 1 j`;
  if (ann.type === 'image') { // Einheitsquadrat des Bildes auf die Eckpunkte abbilden
    const [tl, , br, bl] = ann.points;
    return `/GS gs q ${f(br[0] - bl[0])} ${f(bl[1] - br[1])} ${f(tl[0] - bl[0])} ${f(bl[1] - tl[1])} ${X(bl)} cm /Im Do Q`;
  }
  if (ann.type === 'text') {
    const c = Math.cos(ann.angle || 0), s = Math.sin(ann.angle || 0), out = [];
    if (ann.bg) out.push(`q /BG gs ${hexToRgb(ann.bg).map((v) => f(v / 255)).join(' ')} rg ${poly(textCorners(ann, textPad(ann)))} h f Q`);
    out.push(head, 'BT', `/F1 ${f(ann.size)} Tf`);
    ann.text.split('\n').forEach((line, i) => {
      const v = (ASCENT + i * LINE_HEIGHT) * ann.size, p = [ann.points[0][0] - s * v, ann.points[0][1] + c * v];
      out.push(`${f(c)} ${f(-s)} ${f(s)} ${f(c)} ${X(p)} Tm ${encodeLine(font, line)} Tj`);
    });
    return [...out, 'ET'].join('\n');
  }
  if (ann.type === 'stroke') {
    // quadratische → kubische Bézier
    const curve = ({ from, ctrl, to }) => {
      const k = (a) => [a[0] + (2 / 3) * (ctrl[0] - a[0]), a[1] + (2 / 3) * (ctrl[1] - a[1])];
      return `${X(k(from))} ${X(k(to))} ${X(to)} c`;
    };
    const segs = strokeSegments(ann.points, ann.width), out = [head];
    if (ann.opacity < 1 || hasUniformWidth(ann.points)) out.push(`${f(ann.opacity < 1 ? ann.width : segs[0].width)} w ${X(segs[0].from)} m`, ...segs.map(curve), 'S');
    else for (const s of segs) out.push(`${f(s.width)} w ${X(s.from)} m ${curve(s)} S`);
    return out.join('\n');
  }
  const out = [head, `${f(ann.width)} w`, poly(outline(ann)), ann.type === 'rect' || ann.type === 'ellipse' ? 's' : 'S'];
  if (ann.type === 'arrow') out.push(poly(arrowHead(ann.points, ann.width)), 'S');
  return out.join('\n');
}
function encodeLine(font, line) {
  try { return font.encodeText(line).toString(); } catch {
    return font.encodeText([...line].map((ch) => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join('')).toString();
  }
}
const fontKey = (a) => (a.bold ? (a.italic ? 'HelveticaBoldOblique' : 'HelveticaBold') : a.italic ? 'HelveticaOblique' : 'Helvetica');
/** Schriften und Bilder, die die Anmerkungen brauchen – je Ausgabedatei nur einmal eingebettet. */
async function embedAssets(doc, pages) {
  const fonts = new Map(), images = new Map();
  if (pages.some((p) => p.ocr?.length)) fonts.set('Helvetica', await doc.embedFont(StandardFonts.Helvetica));
  for (const a of pages.flatMap((p) => p.annots)) {
    if (a.type === 'text' && !fonts.has(fontKey(a))) fonts.set(fontKey(a), await doc.embedFont(StandardFonts[fontKey(a)]));
    if (a.type === 'image' && !images.has(a.data)) {
      const bytes = fromBase64(a.data.slice(a.data.indexOf(',') + 1)), jpg = a.data.startsWith('data:image/jpeg'), im = jpg ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
      let raw = null; // JPEG liegt unverändert im Bildobjekt; PNG wird umkodiert und braucht das Original daneben
      images.set(a.data, { ref: im.ref, original: () => (jpg ? im.ref : (raw ??= doc.context.register(PDFRawStream.of(doc.context.obj({}), bytes)))) });
    }
  }
  return { font: (a) => fonts.get(fontKey(a)), ocrFont: () => fonts.get('Helvetica'), image: (a) => images.get(a.data) };
}
function safeWinAnsi(font, text) {
  try { font.encodeText(text); return text; } catch {
    return [...text].map((ch) => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join('');
  }
}
/** Bettet erkannten OCR-Text als unsichtbare, durchsuch- und kopierbare Textebene (3 Tr) ein. */
function embedOcrLayer(doc, page, words, box, font) {
  if (!words?.length || !font) return;
  const ops = ['BT', '3 Tr', '/F1 1 Tf'];
  for (const wd of words) {
    if (!wd?.text?.trim() || !(wd.w > 0) || !(wd.h > 0)) continue;
    const safeText = safeWinAnsi(font, wd.text.trim());
    const fontSize = Math.max(1, wd.h * 0.85);
    const nat = font.widthOfTextAtSize(safeText, fontSize);
    const tz = nat > 0 ? Math.max(20, Math.min(400, (wd.w / nat) * 100)) : 100;
    const px = box.x + wd.x;
    const py = box.y + box.height - (wd.y + wd.h) + wd.h * 0.15;
    const wordText = wd.eol ? safeText : `${safeText} `;
    ops.push(`${f(tz)} Tz ${f(fontSize)} 0 0 ${f(fontSize)} ${f(px)} ${f(py)} Tm ${encodeLine(font, wordText)} Tj`);
  }
  if (ops.length <= 3) return;
  ops.push('ET');
  const ref = doc.context.register(doc.context.flateStream(ops.join('\n'), {
    Type: 'XObject', Subtype: 'Form', BBox: [box.x, box.y, box.x + box.width, box.y + box.height],
    Resources: { Font: { F1: font.ref } },
  }));
  page.node.normalize();
  page.node.addContentStream(doc.context.register(doc.context.flateStream(`q /${page.node.newXObject('Ocr', ref).asString().slice(1)} Do Q`)));
}
function appearanceStream(doc, ann, box, assets) {
  const b = annotationBBox(ann), rect = [box.x + b.x0, box.y + box.height - b.y1, box.x + b.x1, box.y + box.height - b.y0];
  const resources = { ExtGState: { GS: { Type: 'ExtGState', CA: ann.opacity, ca: ann.opacity } } };
  const font = ann.type === 'text' ? assets.font(ann) : null;
  if (font) { resources.Font = { F1: font.ref }; const o = ann.bgOpacity ?? 1; resources.ExtGState.BG = { Type: 'ExtGState', CA: o, ca: o }; }
  if (ann.type === 'image') resources.XObject = { Im: assets.image(ann).ref };
  const ref = doc.context.register(doc.context.flateStream(appearance(ann, box, font), { Type: 'XObject', Subtype: 'Form', BBox: rect, Resources: resources }));
  return { ref, rect };
}
function addAnnotation(doc, page, ann, box, assets) {
  const { ref, rect } = appearanceStream(doc, ann, box, assets);
  const xy = (p) => [box.x + p[0], box.y + box.height - p[1]], ctx = doc.context;
  const d = {
    Type: 'Annot', Rect: rect, F: 4, P: page.ref, C: hexToRgb(ann.color).map((v) => v / 255), CA: ann.opacity,
    BS: { W: ann.width }, AP: { N: ref }, NM: PDFString.of(ann.id), M: PDFString.fromDate(new Date()),
  };
  if (ann.type === 'stroke') Object.assign(d, { Subtype: 'Ink', InkList: [ann.points.flatMap(xy)] });
  else if (ann.type === 'text') Object.assign(d, { Subtype: 'FreeText', C: ann.bg ? hexToRgb(ann.bg).map((v) => v / 255) : [], Contents: PDFHexString.fromText(ann.text), DA: PDFString.of(`${hexToRgb(ann.color).map((v) => f(v / 255)).join(' ')} rg /Helv ${f(ann.size)} Tf`) });
  else if (ann.type === 'image') Object.assign(d, { Subtype: 'Stamp' });
  else if (ann.type === 'line' || ann.type === 'arrow') Object.assign(d, { Subtype: 'Line', L: ann.points.flatMap(xy), LE: ['None', ann.type === 'arrow' ? 'OpenArrow' : 'None'] });
  else Object.assign(d, { Subtype: 'Polygon', Vertices: outline(ann).slice(0, -1).flatMap(xy) });
  const dict = ctx.obj(d);
  const { id, ...data } = ann;
  if (ann.type === 'image') { delete data.data; dict.set(IMAGE_KEY, assets.image(ann).original()); }
  dict.set(DATA_KEY, PDFHexString.fromText(JSON.stringify(data)));
  page.node.addAnnot(ctx.register(dict));
}
function drawTemplate(doc, page, template, w, h, m) {
  const g = templateGeometry(template, w, h, m.left, m.top);
  if (!g.lines.length && !g.dots.length) return;
  const rgb = hexToRgb(g.color).map((v) => f(v / 255)).join(' ');
  const ops = [`q ${rgb} RG ${f(g.lineWidth)} w`, ...g.lines.map(([a, b, c, d]) => `${f(a)} ${f(h - b)} m ${f(c)} ${f(h - d)} l`), 'S'];
  if (g.dots.length) ops.push(`1 J ${f(g.dotSize)} w`, ...g.dots.map(([x, y]) => `${f(x)} ${f(h - y)} m ${f(x)} ${f(h - y)} l`), 'S');
  ops.push('Q');
  page.node.set(N('Contents'), doc.context.register(doc.context.flateStream(ops.join('\n'))));
}

/** Vergrößert den sichtbaren Bereich. Bisher abgeschnittener Inhalt (außerhalb der CropBox) bleibt per Clip unsichtbar. */
function applyMargins(doc, page, m) {
  if (!(m.top || m.right || m.bottom || m.left)) return;
  const b = visibleBox(page), stream = (s) => doc.context.register(doc.context.flateStream(s));
  page.node.normalize(); const contents = page.node.Contents();
  if (contents) page.node.set(N('Contents'), doc.context.obj([stream(`q ${f(b.x)} ${f(b.y)} ${f(b.width)} ${f(b.height)} re W n\n`), ...contents.asArray(), stream('\nQ')]));
  const box = [b.x - m.left, b.y - m.bottom, b.width + m.left + m.right, b.height + m.top + m.bottom];
  page.setMediaBox(...box); page.setCropBox(...box);
}
function materializeInherited(node) {
  for (const key of INHERITED) {
    if (node.has(key)) continue;
    const v = node.getInheritableAttribute(key);
    if (v) node.set(key, v);
  }
}
/** Entfernt unerreichbare Objekte, damit gelöschte Seiten auch wirklich aus der Datei verschwinden. */
export function collectGarbage(doc) {
  const ctx = doc.context, seen = new Set(), t = ctx.trailerInfo, stack = [t.Root, t.Info, t.ID, t.Encrypt].filter(Boolean);
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) continue;
      seen.add(o.tag); const v = ctx.lookup(o); if (v) stack.push(v);
    } else if (o instanceof PDFDict) stack.push(...o.values());
    else if (o instanceof PDFArray) stack.push(...o.asArray());
    else if (o instanceof PDFStream) stack.push(...o.dict.values());
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.tag)) ctx.delete(ref);
}

/**
 * Erzeugt das Ausgabe-PDF.
 *  pages    Seitenmodell      sources  Map srcId → Uint8Array
 *  primary  srcId, dessen Dokument als Basis dient (Lesezeichen, Formulare, Metadaten bleiben erhalten); null = neues Dokument (Split)
 *  flatten  Anmerkungen in den Seiteninhalt einbrennen
 */
export async function buildPdf({ pages, sources, primary = null, flatten = false }) {
  const base = primary ? await load(sources.get(primary)) : await PDFDocument.create();
  const original = primary ? base.getPages() : [];
  original.forEach((p) => materializeInherited(p.node));

  // Kopien je Quelle bündeln, damit gemeinsame Schriften nur einmal landen. Mehrfach genutzte Seiten brauchen je
  // Durchgang einen eigenen Kopierer, sonst entstünden zwei Verweise auf dasselbe Seitenobjekt.
  const result = new Array(pages.length), usedPrimary = new Set(), rounds = new Map();
  pages.forEach((p, i) => {
    if (p.kind === 'blank') return;
    if (p.srcId === primary && !usedPrimary.has(p.srcIndex)) { usedPrimary.add(p.srcIndex); result[i] = original[p.srcIndex]; return; }
    const list = rounds.get(p.srcId) ?? []; rounds.set(p.srcId, list);
    let r = list.find((m) => !m.has(p.srcIndex)); if (!r) list.push(r = new Map());
    r.set(p.srcIndex, i);
  });
  for (const [srcId, list] of rounds) {
    const src = await load(sources.get(srcId));
    for (const r of list) (await base.copyPages(src, [...r.keys()])).forEach((page, k) => { result[[...r.values()][k]] = page; });
  }
  pages.forEach((p, i) => {
    if (p.kind !== 'blank') return;
    const page = result[i] = base.addPage([p.width, p.height]);
    drawTemplate(base, page, p.template, p.width, p.height, pageMargins(p));
  });

  const assets = await embedAssets(base, pages);
  pages.forEach((p, i) => {
    const page = result[i]; if (p.kind === 'pdf') applyMargins(base, page, pageMargins(p));
    const box = visibleBox(page);
    page.setRotation(degrees(p.rotation));
    embedOcrLayer(base, page, p.ocr, box, assets.ocrFont());
    if (!flatten) { p.annots.forEach((a) => addAnnotation(base, page, a, box, assets)); return; }
    if (!p.annots.length) return;
    page.node.normalize(); // klammert vorhandene Inhalte in q/Q
    const ops = p.annots.map((a) => `q /${page.node.newXObject('Anm', appearanceStream(base, a, box, assets).ref).asString().slice(1)} Do Q`);
    page.node.addContentStream(base.context.register(base.context.flateStream(ops.join('\n'))));
  });

  // Gelöschte Seiten leeren (Lesezeichen könnten sie noch referenzieren) und flachen Seitenbaum schreiben.
  original.forEach((p, i) => { if (!usedPrimary.has(i)) for (const k of ['Contents', 'Resources', 'Annots', 'Thumb', 'Parent']) p.node.delete(N(k)); });
  await base.flush();
  const rootRef = base.catalog.get(N('Pages')), root = base.catalog.Pages();
  root.set(N('Kids'), base.context.obj(result.map((p) => p.ref)));
  root.set(N('Count'), PDFNumber.of(result.length));
  for (const k of INHERITED) root.delete(k);
  result.forEach((p) => p.node.set(N('Parent'), rootRef));
  collectGarbage(base);
  return base.save({ updateFieldAppearances: false, addDefaultPage: false, objectsPerTick: 1500 });
}
