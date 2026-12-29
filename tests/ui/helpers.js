import { chromium } from 'playwright-core';
import { serve } from '../../scripts/serve.mjs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { png } from '../unit/helpers.js';

const exe = process.env.CHROME_PATH || (process.platform === 'win32' ? undefined : '/usr/bin/chromium');
export async function launch(size = { width: 1300, height: 850 }) {
  const server = await serve(), browser = await chromium.launch({ executablePath: exe, channel: exe ? undefined : 'msedge', args: ['--no-sandbox', '--disable-dev-shm-usage', '--renderer-process-limit=2'] });
  const page = await browser.newPage({ viewport: size }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.setDefaultTimeout(6000);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  return { page, errors, close: async () => { await browser.close(); server.close(); } };
}
export async function samplePdf(n = 3) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), img = await doc.embedPng(png(8, 8, [200, 30, 30]));
  for (let i = 0; i < n; i++) {
    const p = doc.addPage([595, 842]); p.drawText(`Vorlesung – Seite ${i + 1}`, { x: 60, y: 760, size: 26, font });
    for (let l = 0; l < 14; l++) p.drawText('Der schnelle braune Fuchs springt über den faulen Hund.', { x: 60, y: 700 - l * 20, size: 13, font });
    p.drawImage(img, { x: 60, y: 120, width: 200, height: 200 }); p.drawRectangle({ x: 320, y: 120, width: 200, height: 200, color: rgb(1, 1, 0.8) });
  }
  return doc.save();
}
/** Ersetzt alle offenen Tabs durch genau ein Dokument. */
export const open = async (page, bytes) => { await page.evaluate(async (a) => { for (const d of [...__app.docs]) { d.history.markSaved(); await __app.closeDoc(d); } await __app.openBytes(new Uint8Array(a)); }, [...bytes]); await page.evaluate(() => { __app.viewer.setZoom(0.65); __app.viewer.goto(0); }); await idle(page); };
export const idle = (page) => page.evaluate(() => __app.viewer.whenIdle());
/** Pixelfarbe (RGBA) an Seitenkoordinate (pt, unrotiert) der gewünschten Ebene. */
export const pixel = (page, idx, layer, x, y) => page.evaluate(([i, l, X, Y]) => {
  const v = __app.viewer, p = v.pages[i], e = v.views.get(p.id)?.[l]; if (!e) return null;
  const r = p.rotation, [dx, dy] = r === 90 ? [p.height - Y, X] : r === 180 ? [p.width - X, p.height - Y] : r === 270 ? [Y, p.width - X] : [X, Y];
  return [...e.canvas.getContext('2d').getImageData(Math.floor(dx * e.scale), Math.floor(dy * e.scale), 1, 1).data];
}, [idx, layer, x, y]);
/** Seitenkoordinate → Bildschirm. */
export const toScreen = (page, idx, x, y) => page.evaluate(([i, X, Y]) => { const v = __app.viewer, m = v.matrix(v.pages[i]), r = v.scroller.getBoundingClientRect(); return [r.left + m[0] * X + m[2] * Y + m[4], r.top + m[1] * X + m[3] * Y + m[5]]; }, [idx, x, y]);
export async function drag(page, idx, pts, steps = 6) {
  const s = []; for (const p of pts) s.push(await toScreen(page, idx, ...p));
  await page.mouse.move(...s[0]); await page.mouse.down(); for (const p of s.slice(1)) await page.mouse.move(...p, { steps }); await page.mouse.up();
}
export const annots = (page, i = 0) => page.evaluate((k) => __app.history.state[k].annots, i);
