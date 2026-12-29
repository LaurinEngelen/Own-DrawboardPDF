import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFHexString } from 'pdf-lib';
import { buildPdf, readPdf } from '../../src/core/pdfio.js';
import * as P from '../../src/core/pages.js';
import { createAnnotation, ellipsePoints, rectPoints } from '../../src/core/annotations.js';
import { History } from '../../src/core/history.js';
import { inspect, makePdf } from './helpers.js';

async function open(labels, opts) {
  const raw = await makePdf(labels, opts), { bytes, pages } = await readPdf(raw);
  return { sources: new Map([['s', bytes]]), pages: pages.map((p, i) => P.pdfPage('s', i, p)), primary: 's' };
}
const texts = async (bytes) => (await inspect(bytes)).pages.map((p) => p.text);

test('Notizseiten aller Vorlagen einfügen', async () => {
  const d = await open(['Eins', 'Zwei']);
  const pages = P.insertPages(d.pages, 1, ['blank', 'lined', 'grid', 'dotted'].map((t) => P.blankPage(t)));
  const r = await inspect(await buildPdf({ ...d, pages }));
  assert.deepEqual(r.pages.map((p) => p.text), ['Eins', '', '', '', '', 'Zwei']);
  assert.equal(r.pages[1].ops.length, 0, 'leere Seite hat keinen Inhalt');
  for (const i of [2, 3, 4]) assert.ok(r.pages[i].ops.length > 0, 'Vorlage gezeichnet');
  assert.throws(() => P.blankPage('constructor'));
});
test('Drehen 90/180/270 inkl. vorhandener Rotation', async () => {
  const d = await open(['A', 'B', 'C'], { rotate: { 1: 90 } });
  assert.equal(d.pages[1].rotation, 90);
  let pages = P.rotatePages(d.pages, [d.pages[0].id, d.pages[1].id], 90);
  pages = P.rotatePages(pages, [d.pages[2].id], -90);
  const r = await inspect(await buildPdf({ ...d, pages }));
  assert.deepEqual(r.pages.map((p) => p.rotate), [90, 180, 270]);
  assert.equal(P.rotatePages(pages, [pages[2].id], 90)[2].rotation, 0);
});
test('Löschen entfernt Seiteninhalt physisch, letzte Seite geschützt', async () => {
  const d = await open(['Geheim', 'Bleibt']);
  const pages = P.deletePages(d.pages, [d.pages[0].id]), out = await buildPdf({ ...d, pages });
  assert.deepEqual(await texts(out), ['Bleibt']);
  const doc = await PDFDocument.load(out);
  const leaves = doc.context.enumerateIndirectObjects().filter(([, o]) => o.get?.(PDFName.of('Type')) === PDFName.of('Page'));
  assert.equal(leaves.length, 1);
  assert.throws(() => P.deletePages(pages, [pages[0].id]), /Mindestens eine Seite/);
});
test('Neu anordnen (einzeln und Mehrfachauswahl)', async () => {
  const d = await open(['1', '2', '3', '4']), id = d.pages.map((p) => p.id);
  assert.deepEqual(await texts(await buildPdf({ ...d, pages: P.movePages(d.pages, [id[3]], 0) })), ['4', '1', '2', '3']);
  assert.deepEqual(await texts(await buildPdf({ ...d, pages: P.movePages(d.pages, [id[0], id[2]], 4) })), ['2', '4', '1', '3']);
  assert.deepEqual(P.movePages(d.pages, [id[1]], 1).map((p) => p.id), id, 'auf eigene Position = keine Änderung');
});
test('Merge: weiteres PDF, Metadaten und Titel bleiben', async () => {
  const d = await open(['A1', 'A2']), b = await readPdf(await makePdf(['B1', 'B2'], { size: [300, 300] }));
  d.sources.set('b', b.bytes);
  const pages = P.insertPages(d.pages, 1, b.pages.map((p, i) => P.pdfPage('b', i, p)));
  const r = await inspect(await buildPdf({ ...d, pages }));
  assert.deepEqual(r.pages.map((p) => p.text), ['A1', 'B1', 'B2', 'A2']);
  assert.deepEqual(r.pages[1].view, [0, 0, 300, 300]);
  assert.equal(r.title, 'Testdokument');
});
test('Split: Bereich exportieren, Original unverändert', async () => {
  const d = await open(['1', '2', '3', '4', '5']), before = d.sources.get('s').slice();
  const sel = P.parseRanges('2-3, 5', 5).map((i) => d.pages[i]);
  assert.deepEqual(await texts(await buildPdf({ pages: sel, sources: d.sources })), ['2', '3', '5']);
  assert.deepEqual(d.sources.get('s'), before);
});
test('Seitenbereiche parsen', () => {
  assert.deepEqual(P.parseRanges('1, 3-4', 5), [0, 2, 3]);
  assert.deepEqual(P.parseRanges('4-', 5), [3, 4]);
  assert.deepEqual(P.parseRanges('-2', 5), [0, 1]);
  for (const bad of ['', 'x', '0', '3-2', '1-9', '-']) assert.throws(() => P.parseRanges(bad, 5));
});
test('Duplizierte Seiten sind unabhängige Objekte (auch dreifach und beim Split)', async () => {
  const d = await open(['X', 'Y']);
  let pages = P.duplicatePages(d.pages, [d.pages[0].id]); pages = P.duplicatePages(pages, [pages[0].id]);
  pages = P.rotatePages(pages, [pages[1].id], 90);
  for (const primary of ['s', null]) {
    const r = await inspect(await buildPdf({ ...d, pages, primary }));
    assert.deepEqual(r.pages.map((p) => [p.text, p.rotate]), [['X', 0], ['X', 90], ['X', 0], ['Y', 0]]);
  }
});
test('Vererbte Seitenattribute und Lesezeichen überstehen Umordnung', async () => {
  const doc = await PDFDocument.load(await makePdf(['P', 'Q'])), ctx = doc.context, root = doc.catalog.Pages(), N = PDFName.of;
  for (const p of doc.getPages()) p.node.delete(N('MediaBox'));
  root.set(N('MediaBox'), ctx.obj([0, 0, 444, 666])); root.set(N('Rotate'), ctx.obj(90));
  const outline = ctx.nextRef(), item = ctx.register(ctx.obj({ Title: PDFHexString.fromText('Kapitel'), Parent: outline, Dest: [doc.getPage(1).ref, 'Fit'] }));
  ctx.assign(outline, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 })); doc.catalog.set(N('Outlines'), outline);
  const { bytes, pages: info } = await readPdf(await doc.save());
  const pages = P.movePages(info.map((p, i) => P.pdfPage('s', i, p)), [], 0).reverse();
  const r = await inspect(await buildPdf({ pages, sources: new Map([['s', bytes]]), primary: 's' }));
  assert.deepEqual(r.pages.map((p) => [p.text, p.rotate, p.view[2]]), [['Q', 90, 444], ['P', 90, 444]]);
  assert.equal(r.outline[0].title, 'Kapitel');
});
test('Annotationen: Roundtrip editierbar, für Fremdleser sichtbar, keine Verdopplung', async () => {
  const d = await open(['Seite']);
  const annots = [
    createAnnotation({ type: 'stroke', points: [[10, 10, 0.3], [50, 60, 0.9], [90, 20, 0.5]], color: '#ff0000' }),
    createAnnotation({ type: 'stroke', points: [[10, 100, 0.5], [90, 100, 0.5]], color: '#ffee00', width: 14, opacity: 0.4 }),
    createAnnotation({ type: 'rect', points: rectPoints([10, 10], [60, 60]) }), createAnnotation({ type: 'ellipse', points: ellipsePoints([10, 10], [60, 60]) }),
    createAnnotation({ type: 'arrow', points: [[0, 0], [100, 100]] }), createAnnotation({ type: 'line', points: [[0, 0], [100, 100]] }),
    createAnnotation({ type: 'text', points: [[20, 200]], text: 'Grüße 😀\nZeile 2', size: 14, angle: 0, boxW: 80, boxH: 35 }),
  ];
  let pages = P.updatePage(d.pages, d.pages[0].id, { annots });
  for (let k = 0; k < 2; k++) {
    const out = await buildPdf({ ...d, pages }), r = await inspect(out);
    assert.deepEqual(r.pages[0].annots.map((a) => a.subtype), ['Ink', 'Ink', 'Polygon', 'Polygon', 'Line', 'Line', 'FreeText']);
    assert.ok(r.pages[0].annots.every((a) => a.hasAppearance));
    const again = await readPdf(out);
    const strip = (l) => l.map(({ id, angle, ...a }) => a);
    assert.deepEqual(strip(again.pages[0].annots), strip(annots));
    assert.equal((await inspect(again.bytes)).pages[0].annots.length, 0);
    d.sources.set('s', again.bytes); pages = again.pages.map((p, i) => P.pdfPage('s', i, p));
  }
  const flat = await inspect(await buildPdf({ ...d, pages, flatten: true }));
  assert.equal(flat.pages[0].annots.length, 0); assert.match(flat.pages[0].text, /Seite.*Zeile 2/);
});
test('Undo/Redo über Seitenoperationen', async () => {
  const d = await open(['1', '2']), h = new History(d.pages);
  h.commit(P.rotatePages(h.state, [h.state[0].id], 90)); h.commit(P.deletePages(h.state, [h.state[1].id]));
  assert.ok(h.dirty); assert.equal(h.state.length, 1);
  h.undo(); h.undo(); assert.equal(h.state, d.pages); assert.ok(!h.dirty);
  h.redo(); assert.equal(h.state[0].rotation, 90); h.commit([...h.state]); assert.ok(!h.canRedo);
});
test('Verschlüsselte und defekte Dateien: verständliche Fehlermeldung', async () => {
  const doc = await PDFDocument.load(await makePdf(['X'])); doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1, R: 2 }));
  await assert.rejects(async () => readPdf(await doc.save({ useObjectStreams: false })), /verschlüsselt/);
  await assert.rejects(readPdf(new TextEncoder().encode('kein pdf')), /kann nicht gelesen werden/);
});
