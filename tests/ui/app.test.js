import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { annots, drag, idle, launch, open, pixel, samplePdf, toScreen } from './helpers.js';
import { inspect } from '../unit/helpers.js';

let ctx, page; const shot = process.env.SHOTS;
if (shot) mkdirSync(shot, { recursive: true });
const snap = (n) => shot && page.screenshot({ path: `${shot}/${n}.png` });
before(async () => { ctx = await launch(); page = ctx.page; await open(page, await samplePdf(3)); });
after(async () => { await ctx.close(); assert.deepEqual(ctx.errors, []); });
const reset = async () => { await page.keyboard.press('Escape'); await open(page, await samplePdf(3)); };
const build = async (o) => inspect(Uint8Array.from(await page.evaluate(async (x) => [...await __app.build(x)], o ?? {})));

test('Stift: inkrementell – Zeichnen löst kein Neuzeichnen der Seite aus', async () => {
  const s0 = await page.evaluate(() => ({ ...__app.viewer.stats }));
  await page.keyboard.press('p'); await drag(page, 0, [[100, 400], [200, 430], [300, 380]], 20); await drag(page, 0, [[100, 450], [300, 450]], 20);
  const s1 = await page.evaluate(() => ({ ...__app.viewer.stats })), a = await annots(page);
  assert.equal(a.length, 2); assert.ok(a[0].points.length > 15);
  assert.equal(s1.baseRenders, s0.baseRenders, 'PDF-Seite nicht neu gerendert'); assert.ok(s1.liveSegments - s0.liveSegments > 30);
  assert.equal(s1.inkFull - s0.inkFull, 1, 'Tintenebene genau einmal angelegt'); assert.equal(s1.inkAppend - s0.inkAppend, 1, 'zweiter Strich nur angehängt'); assert.equal(s1.inkDirty, s0.inkDirty);
  assert.ok((await pixel(page, 0, 'ink', 200, 450))[3] > 80);
});
test('Undo/Redo per Tastatur, nur Teilrechteck neu gezeichnet', async () => {
  const d0 = await page.evaluate(() => __app.viewer.stats.inkDirty);
  await page.keyboard.press('Control+z'); assert.equal((await annots(page)).length, 1); assert.equal((await pixel(page, 0, 'ink', 200, 450))[3], 0);
  assert.equal(await page.evaluate(() => __app.viewer.stats.inkDirty), d0 + 1);
  await page.keyboard.press('Control+y'); assert.ok((await pixel(page, 0, 'ink', 200, 450))[3] > 80);
});
test('Lasso: auswählen, verschieben, skalieren, umfärben, duplizieren, löschen', async () => {
  await reset(); await page.keyboard.press('p'); await drag(page, 0, [[200, 440], [300, 440]]); await drag(page, 0, [[200, 600], [300, 600]]);
  await page.keyboard.press('l'); await drag(page, 0, [[180, 410], [320, 410], [320, 470], [180, 470], [180, 412]]);
  assert.equal(await page.evaluate(() => __app.tools.selection?.ids.length), 1); await snap('lasso');
  await drag(page, 0, [[250, 440], [250, 500]]); let a = await annots(page);
  assert.ok(Math.abs(a[0].points[0][1] - 500) < 1, 'verschoben'); assert.ok(Math.abs(a[1].points[0][1] - 600) < 1, 'anderer Strich unberührt');
  const h = await page.evaluate(() => { const b = __app.tools.selBox(), r = __app.viewer.scroller.getBoundingClientRect(); return [b.x1 + r.left, b.y1 + r.top, b.x1 - b.x0, b.y1 - b.y0]; });
  await page.mouse.move(h[0], h[1]); await page.mouse.down(); await page.mouse.move(h[0] + h[2] / 2, h[1] + h[3] / 2, { steps: 5 }); await page.mouse.up();
  let b = await annots(page); const len = (s) => s.points.at(-1)[0] - s.points[0][0]; assert.ok(Math.abs(len(b[0]) / len(a[0]) - 1.5) < 0.05, `skaliert: ${len(b[0]) / len(a[0])}`);
  await page.click('#selbar [data-color="#e02020"]'); assert.equal((await annots(page))[0].color, '#e02020');
  await page.keyboard.press('Control+d'); assert.equal((await annots(page)).length, 3);
  await page.keyboard.press('Delete'); b = await annots(page); assert.equal(b.length, 2); assert.equal(b[1].points[0][1].toFixed(0), '600');
});
test('Kopieren/Einfügen auf andere Seite', async () => {
  await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c'); await page.keyboard.press('PageDown'); await page.keyboard.press('Control+v');
  assert.equal((await annots(page, 1)).length, 2); await page.keyboard.press('Home');
});
test('Lineal: wackliger Strich wird exakt gerade; Winkel per Mausrad und Alt+Pfeil', async () => {
  await reset(); await page.keyboard.press('m'); await page.keyboard.press('p');
  const g = async () => page.evaluate(() => { const r = __app.tools.ruler, b = __app.viewer.scroller.getBoundingClientRect(); return { ...r, X: r.x + b.left, Y: r.y + b.top }; });
  let r = await g(); await page.mouse.move(r.X, r.Y); for (let i = 0; i < 28; i++) await page.mouse.wheel(0, 100);
  await page.keyboard.press('Alt+ArrowRight'); await page.keyboard.press('Alt+ArrowRight'); r = await g(); assert.equal(r.angle, 30);
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), at = (u, v) => [r.X + c * u - s * v, r.Y + s * u + c * v];
  await page.mouse.move(...at(-150, -r.breadth / 2 - 6)); await page.mouse.down(); for (let i = 1; i <= 20; i++) await page.mouse.move(...at(-150 + i * 15, -r.breadth / 2 - 6 + (i % 2 ? 7 : -7))); await page.mouse.up(); await snap('lineal');
  const p = (await annots(page))[0].points, [a, z] = [p[0], p.at(-1)], L = Math.hypot(z[0] - a[0], z[1] - a[1]);
  assert.ok(L > 100); for (const q of p) assert.ok(Math.abs((z[0] - a[0]) * (q[1] - a[1]) - (z[1] - a[1]) * (q[0] - a[0])) / L < 0.01);
  assert.ok(Math.abs((Math.atan2(z[1] - a[1], z[0] - a[0]) * 180) / Math.PI - 30) < 0.05);
  await page.mouse.move(...at(0, 0)); await page.mouse.down(); await page.mouse.move(r.X + 40, r.Y + 25); await page.mouse.up(); const n = await g();
  assert.ok(Math.abs(n.X - r.X - 40) < 1 && Math.abs(n.Y - r.Y - 25) < 1, 'verschoben'); assert.equal((await annots(page)).length, 1);
  await page.keyboard.press('Shift+M'); assert.equal((await g()).kind, 'setsquare'); await snap('geodreieck'); await page.keyboard.press('Shift+M'); assert.equal(await page.evaluate(() => __app.tools.ruler), null);
});
test('Lesemodus: Hintergrund schwarz, Schrift hell, Bild unverändert', async () => {
  await reset(); await page.keyboard.press('p'); await drag(page, 0, [[100, 500], [300, 500]]); await page.keyboard.press('d'); await idle(page); await snap('dunkel');
  assert.deepEqual(await pixel(page, 0, 'base', 20, 20), [0, 0, 0, 255]); assert.deepEqual(await pixel(page, 0, 'base', 160, 620), [200, 30, 30, 255]);
  const y = await pixel(page, 0, 'base', 420, 620); assert.ok(y[0] < 60 && y[1] < 60, `gelbe Fläche dunkel: ${y}`);
  assert.ok((await pixel(page, 0, 'ink', 200, 500))[0] > 200, 'schwarze Tinte wird hell'); assert.equal((await annots(page))[0].color, '#000000', 'gespeichert bleibt Schwarz');
  await page.keyboard.press('d'); await idle(page); assert.deepEqual(await pixel(page, 0, 'base', 20, 20), [255, 255, 255, 255]);
});
test('Seiten: einfügen, drehen, zeichnen auf gedrehter Seite, löschen, Merge, Export', async () => {
  await reset(); await page.keyboard.press('Control+n'); await page.selectOption('select[name=t]', 'grid'); await page.click('dialog .pri'); await page.waitForFunction(() => __app.history.state.length === 4); await idle(page);
  assert.equal(await page.evaluate(() => __app.history.state[1].template), 'grid');
  await page.keyboard.press('Home'); await page.keyboard.press('Control+r'); await idle(page); assert.equal(await page.evaluate(() => __app.history.state[0].rotation), 90);
  await page.keyboard.press('p'); await drag(page, 0, [[60, 300], [60, 500]]); const a = (await annots(page))[0].points; assert.ok(Math.abs(a[0][0] - 60) < 1 && Math.abs(a.at(-1)[1] - 500) < 1); assert.ok((await pixel(page, 0, 'ink', 60, 400))[3] > 80); await snap('gedreht');
  await page.evaluate((b) => __app.append(new Uint8Array(b)), [...await samplePdf(2)]);
  const r = await build(); assert.deepEqual(r.pages.map((p) => p.text.slice(0, 19).trim()), ['Vorlesung – Seite 1', '', 'Vorlesung – Seite 2', 'Vorlesung – Seite 3', 'Vorlesung – Seite 1', 'Vorlesung – Seite 2']);
  assert.equal(r.pages[0].rotate, 90); assert.equal(r.pages[0].annots.length, 1);
  await page.keyboard.press('Control+Delete'); assert.equal(await page.evaluate(() => __app.history.state.length), 5);
});
test('Split-Dialog lädt gewählten Bereich herunter und prüft Eingaben', async () => {
  await reset(); await page.keyboard.press('Control+e'); await page.fill('input[name=r]', '9'); await page.click('dialog .pri'); assert.match(await page.textContent('dialog .err'), /außerhalb/);
  await page.fill('input[name=r]', '3, 1'); const [d] = await Promise.all([page.waitForEvent('download'), page.click('dialog .pri')]);
  const { readFile } = await import('node:fs/promises'), r = await inspect(await readFile(await d.path())); assert.equal(d.suggestedFilename(), 'Test-Auszug.pdf'); assert.deepEqual(r.pages.map((p) => p.text.slice(0, 19)), ['Vorlesung – Seite 3', 'Vorlesung – Seite 1']);
});
test('Seitenleiste: per Drag & Drop umsortieren', async () => {
  await reset(); const ids = await page.evaluate(() => __app.history.state.map((p) => p.id));
  await page.locator('.th').nth(0).dragTo(page.locator('.th').nth(2), { targetPosition: { x: 60, y: 180 } });
  assert.deepEqual(await page.evaluate(() => __app.history.state.map((p) => p.id)), [ids[1], ids[2], ids[0]]);
});
test('Text, Radierer, Formen', async () => {
  await reset(); await page.keyboard.press('t'); await page.mouse.click(...await toScreen(page, 0, 300, 450)); await page.keyboard.type('Größe p'); await page.keyboard.press('Control+Enter');
  let a = await annots(page); assert.equal(a[0].text, 'Größe p'); await page.keyboard.press('r'); await drag(page, 0, [[80, 400], [160, 460]]); await page.keyboard.press('g'); await drag(page, 0, [[80, 480], [160, 520]]); await snap('formen');
  assert.deepEqual((await annots(page)).map((x) => x.type), ['text', 'rect', 'line']); await page.keyboard.press('e'); await drag(page, 0, [[120, 380], [120, 420]]); assert.deepEqual((await annots(page)).map((x) => x.type), ['text', 'line']);
});
test('Radial-Menü und Favoriten', async () => {
  await page.mouse.move(700, 400); await page.keyboard.press('q'); assert.ok(await page.isVisible('#radial button >> nth=0')); await snap('radial'); await page.locator('#radial button').nth(3).click(); assert.ok(!(await page.isVisible('#radial button >> nth=0')));
  assert.ok(await page.locator('[data-act="tool:highlighter"].on').count()); assert.ok(!(await page.isVisible('#favs')), 'keine untere Schnellauswahl'); await page.click('[data-act=favs]');
  const n = await page.locator('#favs .fav').count(); await page.click('#fav-add'); assert.equal(await page.locator('#favs .fav').count(), n + 1);
  await page.locator('#favs .fav').nth(n).click({ button: 'right' }); assert.equal(await page.locator('#favs .fav').count(), n); await page.keyboard.press('3'); assert.equal(await page.inputValue('#color'), '#e02020');
  await page.keyboard.press('F1'); await snap('hilfe'); assert.deepEqual(await page.locator('.keys h3').allTextContents(), ['Datei', 'Bearbeiten', 'Werkzeuge', 'Lineal', 'Seiten', 'Ansicht']);
  assert.ok(await page.evaluate(() => { const d = document.querySelector('dialog').getBoundingClientRect(); return [...document.querySelectorAll('.keys section')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= d.left && r.right <= d.right; }); }), 'alle Gruppen im Dialog sichtbar'); await page.keyboard.press('Escape');
});
test('Ungespeicherte Änderungen: Nachfrage beim Schließen des Tabs, Abbrechen behält das Dokument; Speichern leert den Status', async () => {
  await reset(); await page.keyboard.press('p'); await drag(page, 0, [[200, 440], [300, 440]]); assert.match(await page.title(), /^●/);
  await page.click('.tab.on .x');
  await page.waitForSelector('dialog[open]'); await page.click('[data-cancel]'); assert.equal((await annots(page)).length, 1); assert.match(await page.title(), /Test\.pdf/);
  const [d] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]); await d.path(); await page.waitForFunction(() => !__app.history.dirty);
});
