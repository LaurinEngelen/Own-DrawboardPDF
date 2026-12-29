import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

export async function makePdf(labels, { size = [400, 600], rotate = {} } = {}) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  labels.forEach((t, i) => {
    const p = doc.addPage(size); p.drawText(t, { x: 50, y: size[1] - 100, size: 24, font });
    if (rotate[i]) p.setRotation(degrees(rotate[i]));
  });
  doc.setTitle('Testdokument');
  return doc.save();
}
/** Text, Rotation, Größe und Annotationen aus Sicht eines *anderen* PDF-Lesers (pdf.js). */
export async function inspect(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0, standardFontDataUrl: fileURLToPath(new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)) }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i), t = await p.getTextContent(), ops = await p.getOperatorList();
    out.push({ text: t.items.map((x) => x.str).join(''), rotate: p.rotate, view: p.view, annots: await p.getAnnotations(), ops: ops.fnArray });
  }
  const outline = await doc.getOutline(), meta = await doc.getMetadata();
  await doc.loadingTask.destroy();
  return { pages: out, outline, title: meta.info.Title };
}
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0 >>> 0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
export function png(w, h, [r, g, b]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (t, d) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
export { rgb };
