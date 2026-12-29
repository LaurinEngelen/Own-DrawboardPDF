import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../../src/core/lasso.js';
import * as A from '../../src/core/annotations.js';
import { apply, invert, multiply, pageToDisplay, rotationMatrix } from '../../src/core/geometry.js';

const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
const stroke = (pts, o) => A.createAnnotation({ type: 'stroke', points: pts.map((p) => [...p, 0.5]), ...o });
const scene = () => [stroke([[10, 10], [20, 20]]), stroke([[100, 100], [120, 100]]), A.createAnnotation({ type: 'rect', points: A.rectPoints([15, 5], [30, 30]) }),
  A.createAnnotation({ type: 'text', points: [[12, 40]], text: 'Hi', size: 10, angle: 0, boxW: 12, boxH: 12.5 })];
const box = (a, b, c, d) => [[a, b], [c, b], [c, d], [a, d]];

test('Lasso wählt umschlossene Objekte aller Typen, keine fremden', () => {
  const s = scene();
  assert.deepEqual(L.selectByLasso(s, box(0, 0, 50, 60)), [s[0].id, s[2].id, s[3].id]);
  assert.deepEqual(L.selectByLasso(s, box(90, 90, 130, 110)), [s[1].id]);
  assert.deepEqual(L.selectByLasso(s, [[0, 0], [1, 1]]), []);
});
test('Lasso: Mehrheitsregel nach Länge, auch bei nur zwei Stützpunkten', () => {
  const s = [stroke([[0, 0], [100, 0]])];
  assert.equal(L.selectByLasso(s, box(-5, -5, 60, 5)).length, 1);
  assert.equal(L.selectByLasso(s, box(-5, -5, 40, 5)).length, 0);
});
test('Konkaves Lasso schließt die Einbuchtung aus', () => {
  const u = [[0, 0], [10, 0], [10, 40], [30, 40], [30, 0], [40, 0], [40, 50], [0, 50]];
  assert.equal(L.selectByLasso([stroke([[18, 10], [22, 20]])], u).length, 0);
});
test('Verschieben, Skalieren, Umfärben, Löschen ändern nur die Auswahl und nie das Original', () => {
  const s = scene(), frozen = JSON.stringify(s), ids = [s[0].id];
  const m = L.moveSelection(s, ids, 5, -3); assert.deepEqual(m[0].points[0], [15, 7, 0.5]); assert.equal(m[1], s[1]);
  const k = L.scaleSelection(s, ids, 2, 10, 10); assert.deepEqual(k[0].points[1], [30, 30, 0.5]); assert.equal(k[0].width, 4);
  const c = L.recolorSelection(s, ids, '#00ff00'); assert.equal(c[0].color, '#00ff00'); assert.equal(c[2], s[2]);
  assert.deepEqual(L.deleteSelection(s, ids).map((a) => a.id), s.slice(1).map((a) => a.id));
  assert.equal(JSON.stringify(s), frozen);
});
test('Duplizieren erzeugt neue IDs mit Versatz', () => {
  const s = scene(), r = L.duplicateSelection(s, [s[0].id, s[3].id], 12, 12);
  assert.equal(r.annots.length, 6); assert.equal(r.ids.length, 2); assert.equal(new Set(r.annots.map((a) => a.id)).size, 6);
  assert.deepEqual(r.annots[4].points[0], [22, 22, 0.5]);
});
test('Drehen: vier Vierteldrehungen = Identität; Text dreht mit', () => {
  let s = scene(); const ids = s.map((a) => a.id), o = s;
  s = L.rotateSelection(s, ids, Math.PI / 2, 50, 50); close(s[3].angle, Math.PI / 2);
  for (let i = 0; i < 3; i++) s = L.rotateSelection(s, ids, Math.PI / 2, 50, 50);
  s.forEach((a, i) => a.points.forEach((p, j) => { close(p[0], o[i].points[j][0]); close(p[1], o[i].points[j][1]); }));
});
test('Textskalierung skaliert Schriftgröße und Box; Bounding-Box folgt', () => {
  const s = scene(), t = L.scaleSelection(s, [s[3].id], 3, 12, 40)[3];
  assert.equal(t.size, 30); const b = A.annotationBBox(t); close(b.x1 - b.x0, 38); close(b.y1 - b.y0, 39.5);
});
test('Tipp-Auswahl nimmt oberstes Objekt; Radierer-Hit-Test', () => {
  const s = [stroke([[0, 0], [50, 0]]), stroke([[25, -10], [25, 10]])];
  assert.deepEqual(L.selectAt(s, 25, 0, 3), [s[1].id]); assert.deepEqual(L.selectAt(s, 25, 40, 3), []);
  assert.ok(A.hitTest(A.createAnnotation({ type: 'rect', points: A.rectPoints([0, 0], [100, 100]) }), 0, 50, 2));
  assert.ok(!A.hitTest(A.createAnnotation({ type: 'rect', points: A.rectPoints([0, 0], [100, 100]) }), 50, 50, 2));
});
test('Matrizen: invert/multiply und Seitenrotation bilden Ecken korrekt ab', () => {
  const m = multiply(rotationMatrix(0.7, 3, 4), [2, 0, 0, 2, 5, 6]), i = multiply(m, invert(m));
  [1, 0, 0, 1, 0, 0].forEach((v, k) => close(i[k], v));
  assert.deepEqual(apply(pageToDisplay(90, 400, 600), 0, 0), [600, 0]);
  assert.deepEqual(apply(pageToDisplay(180, 400, 600), 0, 0), [400, 600]);
  assert.deepEqual(apply(pageToDisplay(270, 400, 600), 0, 0), [0, 400]);
});
test('Fremddaten werden validiert', () => {
  assert.equal(A.sanitizeAnnotation({ type: 'stroke', points: [['x', 1]], color: '#000000', width: 1, opacity: 1 }), null);
  assert.equal(A.sanitizeAnnotation({ type: 'constructor', points: [[1, 1]], color: '#000000', width: 1, opacity: 1 }), null);
  assert.equal(A.sanitizeAnnotation({ type: 'line', points: [[1, 1], [2, 2]], color: 'url(x)', width: 1, opacity: 1 }), null);
  assert.ok(A.sanitizeAnnotation({ type: 'line', points: [[1, 1], [2, 2]], color: '#aabbcc', width: 1, opacity: 1 }));
});
