import test from 'node:test';
import assert from 'node:assert/strict';
import { drag, idle, launch, open, samplePdf } from './helpers.js';

const real = () => { // tatsächlich angelegte Canvas-Pixel im DOM, unabhängig von der Buchführung des Caches
  let b = 0; for (const c of document.querySelectorAll('canvas')) b += c.width * c.height * 4; return b;
};
test('120 Seiten scrollen/zoomen bei 64-MB-Budget: echte Canvas-Bytes bleiben unter der Grenze', async (t) => {
  const { page, errors, close } = await launch({ width: 1600, height: 1000 }); t.after(close);
  await open(page, await samplePdf(120)); await page.evaluate(() => __app.viewer.setLimit(64 * 1048576)); await idle(page);
  let max = 0;
  for (const [zoom, stepPx] of [[1, 2500], [0.3, 1500], [4, 9000]]) {
    await page.evaluate((z) => __app.viewer.setZoom(z), zoom);
    for (let i = 0; i < 14; i++) {
      await page.evaluate((d) => { __app.viewer.scroller.scrollTop += d; }, stepPx); if (i % 3 === 0) await idle(page); else await page.waitForTimeout(30);
      const [r, c] = [await page.evaluate(real), await page.evaluate(() => __app.viewer.cache.bytes)]; max = Math.max(max, r); assert.ok(r <= 64 * 1048576 && c <= 64 * 1048576, `${r} / ${c}`);
    }
  }
  await idle(page); const s = await page.evaluate(() => ({ peak: __app.viewer.cache.peak, ev: __app.viewer.cache.evictions, vis: __app.viewer.visible.every((p) => __app.viewer.views.get(p.id).base) }));
  assert.ok(s.vis, 'sichtbare Seiten sind gerendert'); assert.ok(s.ev > 0); t.diagnostic(`max. reale Canvas-Bytes ${(max / 1048576).toFixed(1)} MB, Verdrängungen ${s.ev}`); assert.deepEqual(errors, []);
});
test('Zeichenlatenz: pointermove-Verarbeitung auf einer Seite mit 1500 Strichen', async (t) => {
  const { page, errors, close } = await launch(); t.after(close); await open(page, await samplePdf(1));
  await page.evaluate(() => { const l = Array.from({ length: 1500 }, (_, i) => ({ id: 'x' + i, type: 'stroke', color: '#1a5fd0', width: 1, opacity: 1, points: Array.from({ length: 40 }, (_, k) => [40 + (i % 50) * 10 + k / 4, 40 + Math.floor(i / 50) * 24 + 5 * Math.sin(k), 0.5]) })); __app.history.commit([{ ...__app.history.state[0], annots: l }]); __app.viewer.setPages(__app.history.state); });
  await page.evaluate(() => { const T = __app.tools, m = T.move.bind(T); window.__t = []; T.move = (e) => { const a = performance.now(); m(e); if (T.busy) __t.push(performance.now() - a); }; });
  const s0 = await page.evaluate(() => ({ ...__app.viewer.stats })); await page.keyboard.press('p'); await drag(page, 0, [[60, 200], [500, 300], [100, 500]], 120);
  const r = await page.evaluate(() => ({ t: __t.sort((a, b) => a - b), s: { ...__app.viewer.stats } }));
  assert.equal(r.s.inkFull, s0.inkFull); assert.equal(r.s.inkDirty, s0.inkDirty); assert.equal(r.s.inkAppend, s0.inkAppend + 1); assert.ok(r.t.length > 100);
  const p95 = r.t[Math.floor(r.t.length * 0.95)]; t.diagnostic(`pointermove p50 ${r.t[r.t.length >> 1].toFixed(2)} ms, p95 ${p95.toFixed(2)} ms (n=${r.t.length})`); assert.ok(p95 < 8, `p95 ${p95} ms`); assert.deepEqual(errors, []);
});
