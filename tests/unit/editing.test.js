import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { buildPdf, readPdf } from '../../src/core/pdfio.js';
import * as P from '../../src/core/pages.js';
import * as A from '../../src/core/annotations.js';
import { inspect, makePdf, png } from './helpers.js';

const line = (x, y) => A.createAnnotation({ type: 'line', points: [[x, y], [x + 10, y]] });
const text = (o) => A.createAnnotation({ type: 'text', width: 1, points: [[20, 200]], text: 'Notiz', size: 14, angle: 0, boxW: 40, boxH: 17.5, ...o });
async function open(labels, opts) { const { bytes, pages } = await readPdf(await makePdf(labels, opts)); return { sources: new Map([['s', bytes]]), pages: pages.map((p, i) => P.pdfPage('s', i, p)), primary: 's' }; }

// ---------- Ränder ----------
test('Ränder erweitern: Größe wächst, Anmerkungen bleiben am Inhalt, Original unverändert', () => {
  const p = { ...P.blankPage('blank', { width: 400, height: 600 }), annots: [line(10, 20)] }, q = P.blankPage();
  const [r, same] = P.extendMargins([p, q], [p.id], { right: 100, bottom: 50, left: 30, top: 5 });
  assert.deepEqual([r.width, r.height], [530, 655]); assert.deepEqual(r.annots[0].points, [[40, 25], [50, 25]]); assert.equal(r.annots[0].id, p.annots[0].id); assert.equal(same, q);
  assert.deepEqual(p.annots[0].points, [[10, 20], [20, 20]]); assert.deepEqual(P.contentSize(r), { width: 400, height: 600, rotation: 0 });
  const [again] = P.extendMargins([r], [r.id], { right: 10 }); assert.deepEqual(again.margins, { top: 5, right: 110, bottom: 50, left: 30 }); assert.equal(again.annots, r.annots, 'rechts/unten verschiebt nichts');
});
test('Ränder beziehen sich auf die angezeigte Seite, auch gedreht', () => {
  const want = { 0: 'right', 90: 'top', 180: 'left', 270: 'bottom' };
  for (const [rot, side] of Object.entries(want)) { const p = { ...P.blankPage(), rotation: +rot }, [r] = P.extendMargins([p], [p.id], { right: 40 }); assert.equal(r.margins[side], 40, `${rot}°`); assert.equal(Object.values(r.margins).reduce((a, b) => a + b), 40); }
});
test('Ränder: ungültige Werte und übergroße Seiten werden abgelehnt', () => {
  const l = [P.blankPage()]; assert.equal(P.extendMargins(l, [l[0].id], {}), l);
  for (const bad of [{ top: -1 }, { left: NaN }, { right: Infinity }]) assert.throws(() => P.extendMargins(l, [l[0].id], bad)); assert.throws(() => P.extendMargins(l, [l[0].id], { right: 20000 }), /größer/);
});
test('Ränder im Export: Seitenkasten wächst in die richtige Richtung, Text und Anmerkung bleiben, zweimal speichern stabil', async () => {
  const d = await open(['Inhalt', 'Zwei'], { rotate: { 0: 90 } }); let pages = P.updatePage(d.pages, d.pages[0].id, { annots: [line(50, 60)] });
  pages = P.extendMargins(pages, [pages[0].id], { right: 100, bottom: 20 }); // 90° gedreht: rechts = oben, unten = rechts (unrotiert)
  for (let k = 0; k < 2; k++) {
    const out = await buildPdf({ ...d, pages }), r = await inspect(out);
    assert.deepEqual(r.pages[0].view, [0, 0, 420, 700]); assert.deepEqual([r.pages[0].text, r.pages[0].rotate, r.pages[1].view], ['Inhalt', 90, [0, 0, 400, 600]]);
    assert.equal(r.pages[0].annots[0].rect[1] < 540 && r.pages[0].annots[0].rect[3] > 540, true, 'Anmerkung weiter 60 pt unter der alten Oberkante');
  }
  const again = await readPdf(await buildPdf({ ...d, pages })); assert.deepEqual([again.pages[0].width, again.pages[0].height], [420, 700]); assert.deepEqual(again.pages[0].annots[0].points[0], [50, 160]);
});
test('Vorlagenraster wächst mit, ohne sich unter Notizen zu verschieben', () => {
  for (const t of ['lined', 'grid']) {
    const ys = (g) => g.lines.filter((l) => l[1] === l[3]).map((l) => l[1]), a = ys(P.templateGeometry(t, 400, 600)), b = ys(P.templateGeometry(t, 500, 700, 100, 100));
    for (const y of a) assert.ok(b.some((v) => Math.abs(v - y - 100) < 1e-6), `${t} ${y}`); assert.ok(b.length > a.length);
  }
});
// ---------- Seitenaktionen ----------
test('Seite kopieren und in ein anderes Dokument einfügen', async () => {
  const a = await open(['Quelle']), b = await open(['Ziel']); a.pages[0] = { ...a.pages[0], annots: [line(1, 2)] };
  const copy = P.clonePage(a.pages[0]); assert.notEqual(copy.id, a.pages[0].id); assert.notEqual(copy.annots[0].id, a.pages[0].annots[0].id);
  const r = await inspect(await buildPdf({ pages: P.insertPages(b.pages, 1, [{ ...copy, srcId: 'fremd' }]), sources: new Map([...b.sources, ['fremd', a.sources.get('s')]]), primary: 's' }));
  assert.deepEqual(r.pages.map((p) => [p.text, p.annots.length]), [['Ziel', 0], ['Quelle', 1]]);
});
// ---------- Texteigenschaften ----------
test('Texteigenschaften: Grenzen, Standardwerte, Original unverändert', () => {
  const t = text(), s = A.applyTextStyle(t, { size: 20.04, bold: true, italic: true, bg: '#fff3a3', bgOpacity: 0.5, color: '#e02020' });
  assert.deepEqual([s.size, s.bold, s.italic, s.bg, s.bgOpacity, s.color, s.text, s.id], [20, true, true, '#fff3a3', 0.5, '#e02020', 'Notiz', t.id]); assert.equal(t.bold, undefined);
  const back = A.applyTextStyle(s, { bold: false, italic: false, bg: null }); for (const k of ['bold', 'italic', 'bg', 'bgOpacity']) assert.ok(!(k in back), k);
  assert.equal(A.applyTextStyle(t, { size: 1 }).size, 4); assert.equal(A.applyTextStyle(t, { size: 999 }).size, 200); assert.equal(A.applyTextStyle(t, { size: 'x' }).size, 14); assert.equal(A.applyTextStyle(t, { color: 'red' }).color, '#000000'); assert.ok(!('bg' in A.applyTextStyle(t, { bg: 'url(x)' })));
});
test('Hintergrund vergrößert Trefferfläche und Redraw-Rechteck', () => {
  const t = text(), b = text({ bg: '#ffffff' }); assert.ok(!A.hitTest(t, 18, 198, 0)); assert.ok(A.hitTest(b, 18, 198, 0)); assert.ok(A.annotationBBox(b).x0 < A.annotationBBox(t).x0);
});
test('Texteigenschaften und Bilder: Rundreise bleibt bearbeitbar, eingebrannt mit echter Fettschrift', async () => {
  const d = await open(['Seite']), data = `data:image/png;base64,${png(4, 4, [10, 200, 30]).toString('base64')}`;
  const annots = [text({ bold: true, bg: '#fff3a3', bgOpacity: 0.5 }), text({ italic: true }), text(), A.createAnnotation({ type: 'image', points: A.rectPoints([50, 50], [150, 120]), data })];
  let pages = P.updatePage(d.pages, d.pages[0].id, { annots }); const strip = (l) => l.map(({ id, ...a }) => a);
  for (let k = 0; k < 2; k++) {
    const out = await buildPdf({ ...d, pages }), r = await inspect(out); assert.deepEqual(r.pages[0].annots.map((a) => a.subtype), ['FreeText', 'FreeText', 'FreeText', 'Stamp']); assert.ok(r.pages[0].annots.every((a) => a.hasAppearance));
    const again = await readPdf(out); assert.deepEqual(strip(again.pages[0].annots), strip(annots)); d.sources.set('s', again.bytes); pages = again.pages.map((p, i) => P.pdfPage('s', i, p));
  }
  const raw = Buffer.from(await (await PDFDocument.load(await buildPdf({ ...d, pages, flatten: true }))).save({ useObjectStreams: false })).toString('latin1');
  for (const f of ['/Helvetica-Bold', '/Helvetica-Oblique']) assert.ok(raw.includes(f), f); assert.match(raw, /\/Subtype \/Image/);
});
test('JPEG-Bild wird verlustfrei und nur einmal gespeichert', async () => {
  const jpg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', data = `data:image/jpeg;base64,${jpg}`;
  const d = await open(['S']), im = () => A.createAnnotation({ type: 'image', points: A.rectPoints([0, 0], [10, 10]), data }), out = await buildPdf({ ...d, pages: P.updatePage(d.pages, d.pages[0].id, { annots: [im(), im()] }) });
  assert.deepEqual((await readPdf(out)).pages[0].annots.map((a) => a.data), [data, data]);
  const doc = await PDFDocument.load(out); assert.equal(doc.context.enumerateIndirectObjects().filter(([, o]) => o.contents && Buffer.from(o.contents).equals(Buffer.from(jpg, 'base64'))).length, 1);
});
test('Fremde Bild- und Textdaten werden geprüft', () => {
  const base = { type: 'image', points: A.rectPoints([0, 0], [1, 1]), color: '#000000', width: 1, opacity: 1 }; for (const data of [undefined, 'https://x/y.png', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,"><script>']) assert.equal(A.sanitizeAnnotation({ ...base, data }), null);
  assert.ok(A.sanitizeAnnotation({ ...base, data: 'data:image/png;base64,AAAA' })); const t = A.sanitizeAnnotation({ ...text(), bold: 'ja', bg: 'red', bgOpacity: 0.5 }); assert.ok(!('bold' in t) && !('bg' in t) && !('bgOpacity' in t));
});
