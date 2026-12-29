import test from 'node:test';
import assert from 'node:assert/strict';
import { idle, launch, open, samplePdf } from './helpers.js';

test('Tinte bleibt bei knappem Budget auf allen sichtbaren Seiten sichtbar (Zoom rein → raus → Fenster größer)', async (t) => {
  const { page, errors, close } = await launch({ width: 900, height: 600 }); t.after(close); await open(page, await samplePdf(12));
  await page.evaluate(() => { const h = __app.history; h.commit(h.state.map((p, i) => ({ ...p, annots: [{ id: 'q' + i, type: 'line', color: '#e02020', width: 6, opacity: 1, points: [[50, 400], [500, 400]] }] }))); __app.viewer.setPages(h.state); __app.viewer.setLimit(64 * 1048576); });
  for (const [z, size] of [[6, null], [0.15, null], [3, { width: 1900, height: 1100 }], [0.12, null]]) {
    if (size) await page.setViewportSize(size); await page.evaluate((v) => { __app.viewer.setZoom(v); __app.viewer.goto(0); }, z); await page.waitForTimeout(80); await idle(page);
    const r = await page.evaluate(() => { const v = __app.viewer; return { n: v.visible.length, ink: v.visible.filter((p) => v.views.get(p.id).ink).length, base: v.visible.filter((p) => v.views.get(p.id).base).length, live: v.live.width, bytes: v.cache.bytes }; });
    assert.equal(r.ink, r.n, `Zoom ${z}`); assert.equal(r.base, r.n, `Zoom ${z}`); assert.ok(r.live > 100); assert.ok(r.bytes <= 64 * 1048576);
  }
  assert.deepEqual(errors, []);
});
