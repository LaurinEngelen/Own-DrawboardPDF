import test from 'node:test';
import assert from 'node:assert/strict';
import { blankPage, clonePage, duplicatePages, extendMargins, pdfPage } from '../../src/core/pages.js';
import { buildPdf, readPdf } from '../../src/core/pdfio.js';
import { findInPage, ocrWordsToItems } from '../../src/core/search.js';
import { listOcrLanguages, recognizePng } from '../../electron/ocr.js';
import { inspect, png } from './helpers.js';

test('ocrWordsToItems und findInPage: Suche über Einzel- und Mehrwort-Treffer inkl. Sub-Quad', () => {
  const words = [
    { text: 'Hallo', x: 10, y: 20, w: 50, h: 12 },
    { text: 'Welt', x: 70, y: 20, w: 40, h: 12, eol: true },
    { text: 'DrawboardPDF', x: 10, y: 40, w: 120, h: 12, eol: true },
  ];
  const items = ocrWordsToItems(words);
  assert.equal(items.length, 3);
  assert.equal(items[0].str, 'Hallo ');
  assert.equal(items[1].str, 'Welt');
  assert.equal(items[1].hasEOL, true);

  // Groß-/Kleinschreibung egal, Teilwort -> interpoliertes Sub-Quad
  const sub = findInPage(items, 'board');
  assert.equal(sub.length, 1);
  assert.equal(sub[0].quads.length, 1);
  const [p0, p1] = sub[0].quads[0];
  assert.ok(p0[0] > 10 && p1[0] < 130, 'Sub-Quad liegt innerhalb des Wortes');
  assert.equal(p0[1], 40);

  // Treffer über mehrere Wörter
  const multi = findInPage(items, 'hallo welt');
  assert.equal(multi.length, 1);
  assert.equal(multi[0].quads.length, 2);

  // Kein Treffer / leere Suche
  assert.deepEqual(findInPage(items, 'nichtda'), []);
  assert.deepEqual(findInPage(items, ''), []);
});

test('pages: extendMargins, clonePage und duplicatePages erhalten und verschieben OCR-Wörter', () => {
  const base = {
    ...blankPage('blank', { width: 400, height: 600 }),
    ocr: [{ text: 'Test', x: 50, y: 80, w: 40, h: 12, eol: true }],
  };
  const copy = clonePage(base);
  assert.deepEqual(copy.ocr, base.ocr);
  copy.ocr[0].x = 999;
  assert.equal(base.ocr[0].x, 50, 'clonePage trennt OCR-Objekte');

  const dup = duplicatePages([base], [base.id]);
  assert.equal(dup.length, 2);
  dup[1].ocr[0].y = 123;
  assert.equal(dup[0].ocr[0].y, 80, 'duplicatePages trennt OCR-Objekte');

  const ext = extendMargins([base], [base.id], { left: 30, top: 20, right: 0, bottom: 0 });
  assert.equal(ext[0].ocr[0].x, 80);
  assert.equal(ext[0].ocr[0].y, 100);
});

test('buildPdf bettet unsichtbare OCR-Textebene ein, die pdf.js wieder ausliest', async () => {
  const page = {
    ...blankPage('blank', { width: 400, height: 600 }),
    ocr: [
      { text: 'Vorlesung', x: 40, y: 60, w: 90, h: 18 },
      { text: 'Informatik', x: 140, y: 60, w: 95, h: 18, eol: true },
      { text: 'Übung', x: 40, y: 90, w: 60, h: 16, eol: true },
    ],
  };
  const out = await buildPdf({ pages: [page], sources: new Map(), primary: null });
  const info = await inspect(out);
  assert.equal(info.pages.length, 1);
  assert.match(info.pages[0].text, /Vorlesung/);
  assert.match(info.pages[0].text, /Informatik/);
  assert.match(info.pages[0].text, /Übung/);

  // Auch auf existierender PDF-Seite (z. B. Scan ohne Text) muss die Textebene lesbar sein
  const r = await readPdf(out);
  const scanPage = {
    ...pdfPage('s1', 0, r.pages[0]),
    ocr: [{ text: 'Scanwort', x: 50, y: 200, w: 80, h: 16, eol: true }],
  };
  const out2 = await buildPdf({ pages: [scanPage], sources: new Map([['s1', r.bytes]]), primary: 's1' });
  const info2 = await inspect(out2);
  assert.match(info2.pages[0].text, /Scanwort/);
});

test('electron/ocr: Eingabevalidierung und Sprachliste unter Windows', async () => {
  await assert.rejects(() => recognizePng(null), /Ungültige Bilddaten/);
  await assert.rejects(() => recognizePng(new Uint8Array(0)), /Leere Bilddaten/);
  await assert.rejects(() => recognizePng(png(2, 2, [255, 255, 255]), 'de-DE;calc'), /Ungültiger OCR-Sprachcode/);
  if (process.platform === 'win32') {
    const langs = await listOcrLanguages();
    assert.ok(Array.isArray(langs) && langs.length >= 1, 'Mindestens eine Windows-OCR-Sprache verfügbar');
    assert.ok(langs[0].tag && langs[0].name);
    const blank = await recognizePng(png(64, 32, [255, 255, 255]));
    assert.equal(typeof blank.text, 'string');
    assert.ok(Array.isArray(blank.lines));
  }
});
