import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../src/core/ruler.js';
import { actionFor, comboOf, SHORTCUTS } from '../../src/core/shortcuts.js';
import { darkColor } from '../../src/core/color.js';
import { imageQuads, sparedQuads } from '../../src/core/imagemask.js';

const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
test('Einrasten: Punkte landen exakt auf der Kante, mit Strichbreiten-Versatz nach außen', () => {
  const r = R.createRuler({ x: 0, y: 0, length: 200, breadth: 40 });
  assert.equal(R.findSnapEdge(r, 10, -28), 0); assert.equal(R.findSnapEdge(r, 10, 28), 1); assert.equal(R.findSnapEdge(r, 10, -60), null);
  { const q = R.snapToEdge(r, 0, 10, -28, 0); close(q[0], 10); close(q[1], -20); }
  close(R.snapToEdge(r, 0, 10, -28, 3)[1], -23); close(R.snapToEdge(r, 1, 10, 28, 3)[1], 23);
});
test('Einrasten am gedrehten Lineal ergibt exakt gerade Linie im Linealwinkel', () => {
  const r = R.createRuler({ x: 100, y: 100, angle: 33, length: 400 }), e = R.edges(r)[0];
  const wob = Array.from({ length: 30 }, (_, i) => { const t = i / 29; return R.snapToEdge(r, 0, e[0][0] + t * (e[1][0] - e[0][0]) + Math.sin(i) * 5, e[0][1] + t * (e[1][1] - e[0][1]) + Math.cos(i) * 5); });
  for (const p of wob) { const c = (e[1][0] - e[0][0]) * (p[1] - e[0][1]) - (e[1][1] - e[0][1]) * (p[0] - e[0][0]); close(c / 400, 0, 1e-6); }
});
test('Geodreieck: drei Kanten, 45/45/90, Treffer im Inneren', () => {
  const r = R.createRuler({ kind: 'setsquare', x: 0, y: 0, length: 200 }), e = R.edges(r);
  assert.equal(e.length, 3); close(Math.abs(R.lineAngle(...e[1]) - R.lineAngle(...e[2])), 90);
  assert.ok(R.contains(r, 0, -30)); assert.ok(!R.contains(r, 90, -60));
});
test('Winkelanzeige und Rasterung', () => {
  assert.equal(R.readableAngle(0), 0); assert.equal(R.readableAngle(-30), 30); assert.equal(R.readableAngle(180), 0); assert.equal(R.readableAngle(359.99), 0); assert.equal(R.readableAngle(0.01), 0);
  assert.equal(R.snapAngle(44), 45); assert.equal(R.snapAngle(40), 40); assert.equal(R.snapAngle(-1), 0); assert.equal(R.snapAngle(359), 0);
  const p = R.constrainLine([0, 0], [100, 4]); close(p[1], 0);
});
test('Shortcuts: eindeutig, deutsche Belegung (AltGr) und Umschalt-Symbole', () => {
  assert.equal(new Set(SHORTCUTS.map((s) => s[0])).size, SHORTCUTS.length);
  assert.equal(actionFor({ key: 's', ctrlKey: true }), 'save'); assert.equal(actionFor({ key: 'S', ctrlKey: true, shiftKey: true }), 'saveAs');
  assert.equal(comboOf({ key: '[', ctrlKey: true, altKey: true }), '['); assert.equal(actionFor({ key: '+', ctrlKey: true, shiftKey: true }), 'zoomIn');
  assert.equal(actionFor({ key: 'y' }), null); assert.equal(actionFor({ key: 'ArrowLeft', altKey: true }), 'rulerCCW');
});
test('Lesemodus-Farben: Schwarz↔Weiß, Farbton bleibt', () => {
  assert.equal(darkColor('#000000'), '#ffffff'); assert.equal(darkColor('#ffffff'), '#000000'); assert.equal(darkColor('#ff0000'), '#ff0000'); assert.equal(darkColor('#000080'), '#7f7fff');
});
test('Bildmaske: CTM-Verkettung, Formulare, Scans ausgenommen', () => {
  const OPS = { save: 1, restore: 2, transform: 3, paintFormXObjectBegin: 4, paintFormXObjectEnd: 5, paintImageXObject: 6 };
  const q = imageQuads({ fnArray: [1, 3, 4, 3, 6, 5, 2, 3, 6], argsArray: [null, [2, 0, 0, 2, 10, 10], [[1, 0, 0, 1, 5, 5], null], [50, 0, 0, 40, 0, 0], ['i'], null, null, [100, 0, 0, 200, 0, 0], ['j']] }, OPS);
  assert.deepEqual(q[0][0], [20, 20]); assert.deepEqual(q[0][2], [120, 100]); assert.deepEqual(q[1][2], [100, 200]);
  assert.equal(sparedQuads(q, 100, 200).length, 1);
});
