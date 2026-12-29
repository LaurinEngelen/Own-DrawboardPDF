import test from 'node:test';
import assert from 'node:assert/strict';
import { darkColor, invertPixels } from '../../src/core/color.js';
import { createAnnotation, diffAnnotations } from '../../src/core/annotations.js';

const px = (n, c) => Uint8ClampedArray.from({ length: n * 4 }, (_, i) => [...c, 255][i % 4]);
test('invertPixels: Weiß→Schwarz, geschützter Bereich bleibt, Streifenversatz stimmt', () => {
  const w = 10, d = px(w * 10, [255, 255, 255]), q = [[2, 22], [6, 22], [6, 26], [2, 26]];
  invertPixels(d, w, 20, [q]); // Streifen beginnt bei Gerätezeile 20
  for (let y = 0; y < 10; y++) for (let x = 0; x < w; x++) assert.equal(d[(y * w + x) * 4], x >= 2 && x < 6 && y >= 2 && y < 6 ? 255 : 0, `${x},${y}`);
});
test('invertPixels: überlappende Bilder und Übereinstimmung mit darkColor', () => {
  const d = px(12, [0, 0, 128]); invertPixels(d, 12, 0, [[[1, 0], [6, 0], [6, 1], [1, 1]], [[3, 0], [4, 0], [4, 1], [3, 1]]]);
  assert.deepEqual([...Array(12)].map((_, i) => (d[i * 4] ? 1 : 0)), [1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  assert.equal('#' + [...d.slice(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join(''), darkColor('#000080'));
});
test('Redraw-Diff: Anhängen ohne Löschen, sonst minimales Rechteck', () => {
  const s = (x) => createAnnotation({ type: 'line', points: [[x, 0], [x + 10, 0]] }), [a, b, c] = [s(0), s(100), s(200)];
  assert.equal(diffAnnotations([a, b], [a, b]), null); assert.deepEqual(diffAnnotations([a], [a, b, c]), { append: [b, c] });
  const { dirty } = diffAnnotations([a, b, c], [a, c]); assert.ok(dirty.x0 > 90 && dirty.x1 < 120);
  assert.ok(diffAnnotations([a, b], [a, { ...b, color: '#ff0000' }]).dirty.x0 > 90);
});
