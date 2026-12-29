import { apply, IDENTITY, multiply } from './geometry.js';
/**
 * Bildflächen (PDF-Nutzerraum) aus der pdf.js-Operatorliste, damit der Lesemodus sie nicht invertiert.
 * Stencil-Masken sind bewusst ausgenommen: sie enthalten meist Schrift.
 */
export function imageQuads(opList, OPS) {
  let ctm = IDENTITY; const stack = [], out = [];
  const add = (m) => out.push([[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => apply(m, x, y)));
  opList.fnArray.forEach((fn, i) => {
    const a = opList.argsArray[i];
    switch (fn) {
      case OPS.save: stack.push(ctm); break;
      case OPS.restore: ctm = stack.pop() ?? IDENTITY; break;
      case OPS.transform: ctm = multiply(ctm, Array.from(a)); break;
      case OPS.paintFormXObjectBegin: stack.push(ctm); if (a?.[0]) ctm = multiply(ctm, Array.from(a[0])); break;
      case OPS.paintFormXObjectEnd: ctm = stack.pop() ?? IDENTITY; break;
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: add(ctm); break;
      case OPS.paintImageXObjectRepeat: {
        const [, sx, sy, pos] = a;
        for (let k = 0; k < pos.length; k += 2) add(multiply(ctm, [sx, 0, 0, sy, pos[k], pos[k + 1]]));
        break;
      }
      case OPS.paintInlineImageXObjectGroup: for (const e of a[1]) add(multiply(ctm, Array.from(e.transform))); break;
    }
  });
  return out;
}
export function quadArea(q) {
  let s = 0;
  for (let i = 0; i < q.length; i++) { const [x0, y0] = q[i], [x1, y1] = q[(i + 1) % q.length]; s += x0 * y1 - x1 * y0; }
  return Math.abs(s) / 2;
}
/** Seitenfüllende Bilder sind Scans/Folienhintergründe und müssen mit invertiert werden, sonst bliebe die Seite weiß. */
export const sparedQuads = (quads, w, h, max = 0.85) => quads.filter((q) => quadArea(q) < max * w * h);
