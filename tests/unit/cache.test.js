import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasBytes, fitScale, PageCache } from '../../src/core/cache.js';

test('LRU: ältester ungenutzter Eintrag fliegt zuerst', () => {
  const gone = [], c = new PageCache(300, (k) => gone.push(k));
  for (const k of ['a', 'b', 'c']) { c.reserve(k, 100); c.set(k, k); }
  c.get('a'); c.reserve('d', 100);
  assert.deepEqual(gone, ['b']); assert.equal(c.bytes, 300);
});
test('Gepinnte (sichtbare) Seiten bleiben; unerfüllbare Reservierung verdrängt nichts', () => {
  const c = new PageCache(300);
  c.reserve('v', 200, { pinned: true }); c.reserve('x', 100);
  assert.equal(c.reserve('big', 150), false); assert.ok(c.has('v') && c.has('x')); assert.equal(c.bytes, 300);
  assert.equal(c.reserve('y', 100), true); assert.ok(!c.has('x'));
  c.pin('v', false); assert.equal(c.reserve('big', 250), true); assert.ok(!c.has('v'));
});
test('Limit senken gibt sofort frei, notfalls auch Gepinntes', () => {
  const c = new PageCache(1000); c.reserve('p', 400, { pinned: true }); c.reserve('q', 400);
  c.setLimit(500); assert.deepEqual(c.keys(), ['p']); c.setLimit(100); assert.equal(c.bytes, 0);
});
test('Ersetzen und Löschen verbuchen Bytes korrekt; set nach Verdrängung schlägt fehl', () => {
  const c = new PageCache(100); c.reserve('a', 60); c.reserve('a', 30); assert.equal(c.bytes, 30);
  c.delete('a'); assert.equal(c.bytes, 0); assert.equal(c.set('a', 1), false); assert.throws(() => c.reserve('n', NaN));
});
test('Invariante: 20 000 Zufallsoperationen überschreiten die Grenze nie', () => {
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const c = new PageCache(64 * 1024 * 1024); const live = new Map(); c.onEvict = (k) => live.delete(k);
  for (let i = 0; i < 20000; i++) {
    const k = 'k' + Math.floor(rnd() * 80), op = rnd();
    if (op < 0.6) { const b = Math.floor(rnd() * 20e6); if (c.reserve(k, b, { pinned: rnd() < 0.2 })) live.set(k, b); } else if (op < 0.8) c.pin(k, false); else if (op < 0.9) c.delete(k); else c.get(k);
    assert.ok(c.bytes <= c.limit); assert.equal(c.bytes, [...live.values()].reduce((a, b) => a + b, 0));
  }
  assert.ok(c.peak <= c.limit && c.evictions > 0);
});
test('500-Seiten-Durchlauf bleibt im Budget', () => {
  const c = new PageCache(256e6);
  for (let i = 0; i < 500; i++) assert.ok(c.reserve('p' + i, canvasBytes(1190, 1684)));
  assert.ok(c.peak <= 256e6); assert.ok(c.size < 33);
});
test('fitScale begrenzt Canvas-Bytes, lässt kleine Maßstäbe unverändert', () => {
  assert.equal(fitScale(595, 842, 1.5, 50e6), 1.5);
  for (const max of [1e6, 13e6, 50e6]) { const s = fitScale(595.28, 841.89, 20, max), b = canvasBytes(595.28 * s, 841.89 * s); assert.ok(b <= max && b > max * 0.97); }
});
