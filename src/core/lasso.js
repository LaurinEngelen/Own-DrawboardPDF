import { bboxOf, intersects, pointInPolygon, resample, rotationMatrix, scaling, translation, unionBox } from './geometry.js';
import { annotationBBox, hitTest, newId, outline, transformAnnotation } from './annotations.js';

/** IDs aller Annotationen, deren Umriss zu mindestens `ratio` im Lasso liegt. */
export function selectByLasso(annots, polygon, ratio = 0.5) {
  if (polygon.length < 3) return [];
  const lb = bboxOf(polygon);
  return annots.filter((a) => {
    if (!intersects(annotationBBox(a), lb)) return false;
    const pts = resample(outline(a), 64);
    return pts.filter((p) => pointInPolygon(p[0], p[1], polygon)).length >= pts.length * ratio;
  }).map((a) => a.id);
}
export function selectAt(annots, x, y, radius) {
  for (let i = annots.length - 1; i >= 0; i--) if (hitTest(annots[i], x, y, radius)) return [annots[i].id];
  return [];
}
export function selectionBBox(annots, ids) {
  const set = new Set(ids);
  return annots.reduce((b, a) => (set.has(a.id) ? unionBox(b, annotationBBox(a)) : b), null);
}
const mapSelected = (annots, ids, fn) => { const set = new Set(ids); return annots.map((a) => (set.has(a.id) ? fn(a) : a)); };

export const transformSelection = (annots, ids, m) => mapSelected(annots, ids, (a) => transformAnnotation(a, m));
export const moveSelection = (annots, ids, dx, dy) => transformSelection(annots, ids, translation(dx, dy));
export const scaleSelection = (annots, ids, s, ox, oy) => transformSelection(annots, ids, scaling(Math.max(0.05, s), ox, oy));
export const rotateSelection = (annots, ids, rad, ox, oy) => transformSelection(annots, ids, rotationMatrix(rad, ox, oy));
export const recolorSelection = (annots, ids, color) => mapSelected(annots, ids, (a) => ({ ...a, color }));
export function deleteSelection(annots, ids) { const set = new Set(ids); return annots.filter((a) => !set.has(a.id)); }
export function cloneAnnotations(list, dx = 0, dy = 0) {
  return list.map((a) => ({ ...transformAnnotation(a, translation(dx, dy)), id: newId() }));
}
export function duplicateSelection(annots, ids, dx = 12, dy = 12) {
  const set = new Set(ids), copies = cloneAnnotations(annots.filter((a) => set.has(a.id)), dx, dy);
  return { annots: [...annots, ...copies], ids: copies.map((c) => c.id) };
}
