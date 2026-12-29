import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFArray, degrees } from 'pdf-lib';
import { drag, launch, open, pixel, samplePdf } from './helpers.js';

test('Export liegt pixelgenau: CropBox-Versatz + Rotation, eingebrannt und als Standard-Annotation', async (t) => {
  const { page, errors, close } = await launch(); t.after(close);
  const doc = await PDFDocument.create(); const p = doc.addPage([700, 900]); p.setCropBox(50, 80, 500, 700); p.setRotation(degrees(90));
  await open(page, await doc.save());
  await page.keyboard.press('p'); await page.keyboard.press(']'); for (let i = 0; i < 12; i++) await page.keyboard.press(']'); // dicker Strich
  await drag(page, 0, [[100, 200], [100, 400]]); await page.keyboard.press('r'); await drag(page, 0, [[250, 150], [400, 300]]);
  const probes = [[100, 300, true], [130, 300, false], [250, 220, true], [325, 225, false]];
  for (const [x, y, on] of probes) assert.equal((await pixel(page, 0, 'ink', x, y))[3] > 100, on, `Anzeige ${x},${y}`);
  const flat = await page.evaluate(async () => [...await __app.build({ flatten: true })]), std = await page.evaluate(async () => [...await __app.build()]);
  // privaten Schlüssel entfernen → pdf.js zeichnet die Annotation wie jeder fremde Reader über ihre Appearance
  const foreign = await PDFDocument.load(Uint8Array.from(std)), arr = foreign.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
  for (let i = 0; i < arr.size(); i++) arr.lookup(i).delete(PDFName.of('PDFAnnotatorData'));
  for (const bytes of [Uint8Array.from(flat), await foreign.save()]) {
    await open(page, bytes); assert.equal(await page.evaluate(() => __app.history.state[0].annots.length), 0);
    for (const [x, y, on] of probes) { const c = await pixel(page, 0, 'base', x, y); assert.equal(Math.min(c[0], c[1], c[2]) < 150, on, `Export ${x},${y}: ${c}`); }
  }
  assert.deepEqual(errors, []);
});
