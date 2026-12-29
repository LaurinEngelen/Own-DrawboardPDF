import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { annots, drag, idle, launch, open, pixel, samplePdf, toScreen } from './helpers.js';
import { inspect, png } from '../unit/helpers.js';

let ctx, page, pdf;
before(async () => { ctx = await launch(); page = ctx.page; pdf = [...await samplePdf(3)]; });
after(async () => { await ctx.close(); assert.deepEqual(ctx.errors, []); });
const reset = () => open(page, pdf);
const addTab = (name) => page.evaluate(([b, n]) => __app.openBytes(new Uint8Array(b), n), [pdf, name]);
const tabs = async () => (await page.locator('.tab [role=tab]').allTextContents()).map((s) => s.trim());
const build = async () => inspect(Uint8Array.from(await page.evaluate(async () => [...await __app.build()])));
const pages = () => page.evaluate(() => __app.history.state.map(({ kind, template, rotation, width, height }) => ({ kind, template, rotation, width, height })));
const context = async (x, y, i = 0) => page.mouse.click(...await toScreen(page, i, x, y), { button: 'right' });
const item = (name) => page.getByRole('menuitem', { name, exact: true });
const pick = async (...names) => { for (const n of names) await item(n).click(); await idle(page); };

test('Start zeigt die Bibliothek; Import mehrerer Ordner gruppiert nach Kurs und übersteht einen Neustart', async () => {
  assert.ok(await page.isVisible('#library .empty')); const f = (path) => ({ path, name: path.split('/').pop(), size: 1, mtime: 1, chain: path.split('/').slice(0, -1) });
  await page.evaluate((files) => __app.addImported({ files }), ['Studium/Computergrafik/A.pdf', 'Studium/Computergrafik/Übungen/B.pdf', 'Studium/Robotik/C.pdf'].map(f));
  assert.deepEqual(await page.locator('.fold b').allTextContents(), ['Computergrafik', 'Robotik']); await page.evaluate(() => __app.saved); await page.reload(); await page.waitForSelector('.fold');
  await page.click('.fold .card >> nth=0'); assert.deepEqual(await page.locator('.nm span').allTextContents(), ['A', 'B']); await page.click('[data-lib=back]');
  await page.click('[data-view=list]'); assert.equal(await page.locator('tbody tr').count(), 3); assert.deepEqual(await page.locator('.lib-group h2').allTextContents(), ['Computergrafik2 PDFs', 'Robotik1 PDF']); await page.click('[data-key=name]'); await page.click('[data-key=name]'); assert.deepEqual(await page.locator('.nm span').allTextContents(), ['B', 'A', 'C']);
  await page.fill('#lib-search', 'robot'); assert.deepEqual(await page.locator('.nm span').allTextContents(), ['C']); await page.fill('#lib-search', '');
});
test('Ordner- und Mehrfachauswahl über den Dialog', async (t) => {
  const { mkdir, mkdtemp, rm, writeFile } = await import('node:fs/promises'), { join } = await import('node:path'), { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'ui-')); t.after(() => rm(dir, { recursive: true, force: true })); await mkdir(join(dir, 'Datenbanken/Folien'), { recursive: true });
  for (const n of ['Datenbanken/SQL.pdf', 'Datenbanken/Folien/Index.pdf', 'Eins.pdf', 'Zwei.pdf']) await writeFile(join(dir, n), Buffer.from(pdf));
  const add = async (label, what) => { await page.click('[data-lib=add]'); const [c] = await Promise.all([page.waitForEvent('filechooser'), item(label).click()]); await c.setFiles(what); };
  await add('Ganze Ordner (inkl. Unterordner) …', join(dir, 'Datenbanken')); await page.waitForFunction(() => __app.library.lib.items.filter((i) => i.group === 'Datenbanken').length === 2);
  await add('PDF-Dateien …', [join(dir, 'Eins.pdf'), join(dir, 'Zwei.pdf')]); await page.waitForFunction(() => __app.library.lib.items.length === 7);
  await page.click('.nm button:has-text("Index")'); await page.waitForFunction(() => __app.history?.state.length === 3 && !__app.showLib); assert.deepEqual(await tabs(), ['Index']);
  await page.click('[data-act=library]'); assert.equal(await page.locator('.nm:has-text("Index") .dot').count(), 1); assert.equal(await page.locator('.lib-group:last-child .nm span').first().textContent(), 'Zwei', 'Sortierung bleibt');
  await page.click('.nm button:has-text("Index")'); assert.equal(await page.evaluate(() => __app.docs.length), 1, 'nicht doppelt geöffnet');
});
test('Verschieben, Tags und Entfernen in der Bibliothek', async () => {
  await page.click('[data-act=library]'); await page.locator('tr:has-text("Eins") [data-lib=check]').check(); await page.locator('tr:has-text("Zwei") [data-lib=check]').check();
  await page.click('[data-lib=sel-move]'); await page.fill('dialog input[name=n]', 'Klausuren'); await page.click('dialog .pri'); await page.click('[data-lib=sel-tags]'); await page.fill('dialog input[name=t]', 'wichtig, <b>x</b>'); await page.click('dialog .pri');
  await page.waitForFunction(() => !document.querySelector('dialog')); const l = await page.evaluate(() => __app.library.lib.items.filter((i) => i.group === 'Klausuren').map((i) => i.tags)); assert.deepEqual(l, [['wichtig', '<b>x</b>'], ['wichtig', '<b>x</b>']]);
  await page.click('[data-lib=sel-remove]'); assert.equal(await page.locator('tbody tr').count(), 5); await page.click('[data-view=folders]'); assert.match(await page.locator('.fold:has-text("Klausuren")').textContent(), /0 PDFs/, 'eigener Ordner bleibt leer erhalten');
});
test('Tabs: wechseln behält Zeichnung, Undo und Ansicht; Hintergrund-Tabs geben pdf.js frei', async () => {
  await reset(); await page.keyboard.press('p'); await drag(page, 0, [[100, 400], [300, 400]]); await page.evaluate(() => __app.viewer.goto(1)); const top = await page.evaluate(() => __app.viewer.scroller.scrollTop);
  await addTab('Zwei.pdf'); await idle(page); assert.deepEqual(await tabs(), ['Test', 'Zwei']); assert.equal((await annots(page)).length, 0);
  assert.deepEqual(await page.evaluate(() => __app.docs.map((d) => [...d.sources.values()].map((s) => !!s.doc))), [[false], [true]]);
  await page.click('.tab >> nth=0'); await page.waitForFunction(() => __app.active === __app.docs[0]); await idle(page); assert.equal((await annots(page)).length, 1); assert.equal(await page.evaluate(() => __app.viewer.scroller.scrollTop), top); assert.equal(await page.evaluate(() => __app.viewer.zoom), 0.65);
  await page.evaluate(() => __app.viewer.goto(0)); await idle(page); assert.ok((await pixel(page, 0, 'ink', 200, 400))[3] > 80); assert.ok((await pixel(page, 0, 'base', 160, 620))[0] > 150);
  await page.keyboard.press('Control+z'); assert.equal((await annots(page)).length, 0);
});
test('Schnelles Hin- und Herwechseln endet beim zuletzt gewählten Tab', async () => {
  for (let k = 0; k < 6; k++) await page.evaluate((i) => { document.querySelectorAll('.tab [role=tab]')[i].click(); }, k % 2);
  await page.waitForFunction(() => __app.active === __app.docs[1] && [...__app.docs[1].sources.values()][0].doc); await idle(page);
  assert.ok(await page.evaluate(() => __app.viewer.visible.every((p) => __app.viewer.views.get(p.id).base))); assert.equal(await page.evaluate(() => [...__app.docs[0].sources.values()][0].doc), null);
});
test('Bibliothek-Icon ganz links springt hin und zurück; Kürzel wirken dort nicht auf das PDF', async () => {
  const box = await page.locator('#home button').boundingBox(); assert.ok(box.x < 12 && box.y < 12, 'links oben'); const n = (await pages()).length;
  await page.click('#home button'); assert.ok(await page.isVisible('#library')); await page.keyboard.press('Control+Delete'); assert.equal((await pages()).length, n); await page.click('#home button'); assert.ok(!(await page.isVisible('#library'))); assert.equal(await page.locator('.tab.on').count(), 1);
});
test('Überlauf-Menü bei vielen Tabs; + bietet Öffnen und Notizbuch; letzter Tab führt zur Bibliothek', async () => {
  assert.ok(!(await page.isVisible('#tab-more'))); for (let i = 0; i < 11; i++) await addTab(`Datei ${i}.pdf`); assert.ok(await page.isVisible('#tab-more'));
  await page.click('#tab-more'); assert.equal(await page.locator('.menu .row').count(), 13); await page.click('.menu .row >> nth=0'); await page.waitForFunction(() => __app.active === __app.docs[0]); assert.ok(await page.evaluate(() => { const a = document.querySelector('.tab.on').getBoundingClientRect(), b = document.querySelector('#tablist').getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1; }), 'aktiver Tab sichtbar');
  await page.click('#tab-new'); await item('Neues Notizbuch').click(); await page.waitForFunction(() => __app.active.file.name === 'Notizbuch.pdf'); assert.equal((await pages())[0].template, 'lined');
  await reset(); await page.click('.tab.on .x'); await page.waitForSelector('#library:not([hidden])'); assert.equal(await page.title(), 'DrawboardPDF');
});
test('Keine Leiste am unteren Rand der Seite', async () => {
  await reset(); const hit = await page.evaluate(() => { const r = document.querySelector('#view').getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.bottom - 20).closest('#scroller') !== null; }); assert.ok(hit);
});
test('Rechtsklick: Seite hinzufügen, duplizieren, drehen, löschen, kopieren/einfügen', async () => {
  await reset(); await context(100, 500); await pick('Seite hinzufügen', 'Kariert'); let p = await pages(); assert.deepEqual([p.length, p[1].template], [4, 'grid']);
  await page.evaluate(() => __app.viewer.goto(0)); await context(100, 500); await pick('Im Uhrzeigersinn drehen'); assert.equal((await pages())[0].rotation, 90); await context(100, 500); await pick('Gegen den Uhrzeigersinn drehen'); assert.equal((await pages())[0].rotation, 0);
  await context(100, 500); await pick('Seite duplizieren'); assert.equal((await pages()).length, 5); await context(100, 500); await pick('Seite löschen'); p = await pages(); assert.deepEqual([p.length, p[0].kind, p[1].template], [4, 'pdf', 'grid']);
  await context(100, 500); await pick('Seite kopieren'); await addTab('Ziel.pdf'); await idle(page); await context(100, 300); await pick('Kopierte Seite einfügen'); await page.waitForFunction(() => __app.history.state.length === 4); await idle(page);
  assert.deepEqual((await build()).pages.map((x) => x.text.slice(0, 19)), ['Vorlesung – Seite 1', 'Vorlesung – Seite 1', 'Vorlesung – Seite 2', 'Vorlesung – Seite 3']); assert.ok(await page.evaluate(() => __app.viewer.views.get(__app.history.state[1].id)?.base), 'eingefügte Seite gerendert');
});
test('Rechtsklick: Ränder erweitern – Inhalt bleibt, neuer Platz ist weiß, auch gedreht und im Lesemodus', async () => {
  await reset(); await page.keyboard.press('p'); await drag(page, 0, [[100, 500], [300, 500]]); await context(100, 400); await pick('Seitenränder erweitern', 'Links (+25 %)'); const [p] = await pages(); assert.ok(Math.abs(p.width - 595 * 1.25) < 0.01); const dx = 595 / 4;
  assert.ok(Math.abs((await annots(page))[0].points[0][0] - 100 - dx) < 1); assert.deepEqual(await pixel(page, 0, 'base', 160 + dx, 620), [200, 30, 30, 255]); assert.deepEqual(await pixel(page, 0, 'base', 60, 620), [255, 255, 255, 255]); assert.ok((await pixel(page, 0, 'ink', 200 + dx, 500))[3] > 80);
  await page.keyboard.press('Control+r'); await idle(page); assert.deepEqual(await pixel(page, 0, 'base', 160 + dx, 620), [200, 30, 30, 255]);
  await page.keyboard.press('d'); await idle(page); assert.deepEqual(await pixel(page, 0, 'base', 160 + dx, 620), [200, 30, 30, 255]); assert.deepEqual(await pixel(page, 0, 'base', 60, 620), [0, 0, 0, 255]); await page.keyboard.press('d'); await idle(page);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); assert.equal((await pages())[0].width, 595);
  await context(100, 400); await pick('Seitenränder erweitern', 'Eigene Maße …'); await page.fill('dialog [name=right]', '0'); await page.fill('dialog [name=bottom]', '25.4'); await page.check('dialog [name=all]'); await page.click('dialog .pri'); await page.waitForFunction(() => __app.history.state.every((q) => Math.abs(q.height - 914) < 0.01));
});
test('Rechtsklick wählt die getroffene Anmerkung; kopieren, an Klickstelle einfügen, löschen, alle auswählen', async () => {
  await reset(); await page.keyboard.press('p'); await drag(page, 0, [[200, 440], [300, 440]]); await context(250, 440); assert.equal(await page.evaluate(() => __app.tools.selection.ids.length), 1); await pick('Kopieren');
  await context(400, 550); await pick('Einfügen'); let a = await annots(page); assert.equal(a.length, 2); assert.ok(Math.abs((a[1].points[0][0] + a[1].points.at(-1)[0]) / 2 - 400) < 2 && Math.abs(a[1].points[0][1] - 550) < 2);
  await context(500, 700); await pick('Alle Anmerkungen auswählen'); assert.equal(await page.evaluate(() => __app.tools.selection.ids.length), 2); const b = await toScreen(page, 0, 300, 500); await page.mouse.click(...b, { button: 'right' }); await pick('Ausschneiden'); a = await annots(page); assert.equal(a.length, 0);
});
test('Rechtsklick: gesamten Text auswählen und kopieren', async () => {
  await ctx.page.context().grantPermissions(['clipboard-read', 'clipboard-write']); await context(100, 400); await item('Gesamten Text auswählen').click(); await page.waitForFunction(() => __app.tools.textSel);
  const s = await page.evaluate(() => ({ q: __app.tools.textSel.quads[0], svg: !!document.querySelector('.tsel') })); assert.ok(s.svg); assert.ok(Math.abs(s.q[0][0] - 60) < 1 && s.q[2][1] < 82 && s.q[0][1] > 82, `Markierung liegt auf der Zeile: ${s.q}`);
  await page.keyboard.press('Control+c'); assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Vorlesung – Seite 1\r?\n?Der schnelle/); await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => __app.tools.textSel), null);
});
test('Schwebendes Text-Menü: erscheint beim Tippen, ändert live, Fokus bleibt im Textfeld', async () => {
  await reset(); await context(150, 500); await pick('Textfeld einfügen'); await page.keyboard.type('Hallo'); assert.ok(await page.isVisible('#textbar'));
  const gap = await page.evaluate(() => { const a = document.querySelector('textarea.edit').getBoundingClientRect(), b = document.querySelector('#textbar').getBoundingClientRect(); return Math.max(a.top - b.bottom, b.top - a.bottom, b.left - a.right, a.left - b.right); }); assert.ok(gap >= 0 && gap < 30, `direkt daneben: ${gap}`);
  const css = (k) => page.evaluate((x) => getComputedStyle(document.querySelector('textarea.edit'))[x], k), before = parseFloat(await css('fontSize'));
  await page.click('[data-tx=bigger]'); assert.ok(parseFloat(await css('fontSize')) > before); await page.fill('[data-tx=size]', '30'); await page.keyboard.press('Enter'); await page.click('[data-tx=bold]'); await page.keyboard.press('Control+i'); await page.click('.sw[data-tx=color][data-value="#e02020"]'); await page.click('.sw[data-tx=bg][data-value="#cfe8ff"]');
  await page.locator('[data-tx=bgOpacity]').fill('50'); assert.equal(await css('color'), 'rgb(224, 32, 32)'); assert.equal(await css('backgroundColor'), 'rgba(207, 232, 255, 0.5)'); assert.equal(await css('fontStyle'), 'italic');
  await page.focus('textarea.edit'); await page.keyboard.type(' Welt'); await page.keyboard.press('Control+Enter'); assert.ok(!(await page.isVisible('#textbar'))); const [a] = await annots(page);
  assert.deepEqual([a.text, a.size, a.bold, a.italic, a.color, a.bg, a.bgOpacity], ['Hallo Welt', 30, true, true, '#e02020', '#cfe8ff', 0.5]); const c = await pixel(page, 0, 'ink', a.points[0][0] - 3, a.points[0][1] + 10); assert.ok(c[3] > 110 && c[3] < 145 && c[2] > 240, `Hintergrund halbtransparent: ${c}`);
});
test('Vorhandenen Text bearbeiten: Menü folgt beim Scrollen, Löschen entfernt, Escape verwirft', async () => {
  const at = async () => { const [a] = await annots(page); await page.mouse.click(...await toScreen(page, 0, a.points[0][0] + 20, a.points[0][1] + 15)); await page.waitForSelector('#textbar'); }; await page.keyboard.press('t'); await at(); const y0 = (await page.locator('textarea.edit').boundingBox()).y;
  await page.evaluate(() => { __app.viewer.scroller.scrollTop += 60; }); await page.waitForTimeout(80); assert.ok(Math.abs(y0 - 60 - (await page.locator('textarea.edit').boundingBox()).y) < 1.5); await page.click('[data-tx=smaller]'); await page.keyboard.press('Escape'); assert.equal((await annots(page))[0].size, 30);
  await at(); await page.click('[data-tx=delete]'); assert.equal((await annots(page)).length, 0);
  await page.evaluate(() => { __app.prefs.tools.text = { color: '#000000', width: 14 }; });
});
test('Bild einfügen: sichtbar, verschiebbar, im Export enthalten und wieder bearbeitbar', async () => {
  await reset(); await context(100, 500); const [c] = await Promise.all([page.waitForEvent('filechooser'), item('Bild einfügen …').click()]); await c.setFiles({ name: 'b.png', mimeType: 'image/png', buffer: png(40, 20, [20, 160, 60]) }); await page.waitForFunction(() => __app.history.state[0].annots.length === 1);
  let [a] = await annots(page); assert.equal(a.type, 'image'); const mid = (q) => [(q.points[0][0] + q.points[2][0]) / 2, (q.points[0][1] + q.points[2][1]) / 2]; assert.deepEqual((await pixel(page, 0, 'ink', ...mid(a))), [20, 160, 60, 255]);
  const [x, y] = mid(a); await drag(page, 0, [[x, y], [x + 100, y + 50]]); [a] = await annots(page); assert.ok(Math.abs(mid(a)[0] - x - 100) < 1); const bytes = await page.evaluate(async () => [...await __app.build()]); assert.equal((await inspect(Uint8Array.from(bytes))).pages[0].annots[0].subtype, 'Stamp');
  await open(page, bytes); await page.waitForFunction(() => __app.images.get(__app.history.state[0].annots[0].data)); await page.waitForTimeout(100); await idle(page); assert.deepEqual(await pixel(page, 0, 'ink', x + 100, y + 50), [20, 160, 60, 255], 'nach dem Laden gezeichnet');
});
test('Hell/Dunkel umschaltbar und gemerkt; Icons einheitlich 1.75', async () => {
  const theme = () => page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]); const a = await theme(); await page.click('#theme'); const b = await theme(); assert.notEqual(a[0], b[0]); assert.notEqual(a[1], b[1]); assert.equal(await page.evaluate(() => JSON.parse(localStorage.prefs).theme), b[0]);
  assert.deepEqual(await page.evaluate(() => [...new Set([...document.querySelectorAll('#tabs svg.i,#bar svg.i,#side svg.i')].map((s) => { const c = getComputedStyle(s); return `${c.strokeWidth} ${c.strokeLinecap}`; }))]), ['1.75px round']);
});
test('Hand als Standard, Abwählen springt zur Hand zurück, Auswählen/Verschieben verschiebt direkt', async () => {
  await page.reload(); await page.waitForSelector('#library');
  await reset();
  assert.ok(await page.locator('[data-act="tool:pan"].on').count(), 'startet in der Hand');
  await drag(page, 0, [[150, 400], [250, 420]]);
  assert.equal((await annots(page)).length, 0, 'Hand erstellt keine Anmerkungen');

  await page.click('[data-act="tool:pen"]');
  assert.ok(await page.locator('[data-act="tool:pen"].on').count());
  await page.click('[data-act="tool:pen"]');
  assert.ok(await page.locator('[data-act="tool:pan"].on').count(), 'erneuter Klick springt zur Hand zurück');

  await page.click('[data-act="tool:pen"]');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('[data-act="tool:pan"].on').count(), 'Escape ohne Auswahl springt zur Hand zurück');

  // Stiftstrich, Textfeld und Bild erstellen und mit "select" direkt verschieben
  await page.keyboard.press('p'); await drag(page, 0, [[120, 440], [220, 440]]);
  await context(150, 580); await pick('Textfeld einfügen'); await page.keyboard.type('Verschieb mich'); await page.keyboard.press('Control+Enter');
  await context(350, 520); const [c] = await Promise.all([page.waitForEvent('filechooser'), item('Bild einfügen …').click()]);
  await c.setFiles({ name: 'b.png', mimeType: 'image/png', buffer: png(40, 20, [20, 160, 60]) });
  await page.waitForFunction(() => __app.history.state[0].annots.length === 3);
  assert.ok(await page.locator('[data-act="tool:select"].on').count(), 'Bild-Einfügen aktiviert Auswählen');
  await page.click('[data-act="tool:pan"]');
  await page.click('[data-act="tool:select"]');
  assert.ok(await page.locator('[data-act="tool:select"].on').count());
  // Strich direkt anklicken und ziehen
  await drag(page, 0, [[170, 440], [170, 480]]);
  let a = await annots(page);
  assert.ok(Math.abs(a[0].points[0][1] - 480) < 2, 'Strich direkt verschoben');

  // Text direkt anklicken und ziehen
  const tx = a[1].points[0][0] + 15, ty = a[1].points[0][1] + 10;
  await drag(page, 0, [[tx, ty], [tx + 60, ty + 30]]);
  a = await annots(page);
  assert.ok(Math.abs(a[1].points[0][0] + 15 - (tx + 60)) < 2, 'Text direkt verschoben');

  // Doppelklick auf Text öffnet Texteditor
  const tscr = await toScreen(page, 0, a[1].points[0][0] + 15, a[1].points[0][1] + 10);
  await page.mouse.dblclick(...tscr);
  await page.waitForSelector('textarea.edit');
  await page.keyboard.press('Escape');

  // Bild direkt anklicken und ziehen
  const mid = [(a[2].points[0][0] + a[2].points[2][0]) / 2, (a[2].points[0][1] + a[2].points[2][1]) / 2];
  await drag(page, 0, [[mid[0], mid[1]], [mid[0] + 50, mid[1] + 40]]);
  a = await annots(page);
  const mid2 = [(a[2].points[0][0] + a[2].points[2][0]) / 2, (a[2].points[0][1] + a[2].points[2][1]) / 2];
  assert.ok(Math.abs(mid2[0] - (mid[0] + 50)) < 2, 'Bild direkt verschoben');

  // Aufziehen eines Auswahlrahmens auf leerer Fläche wählt mehrere Anmerkungen aus
  await page.mouse.click(...await toScreen(page, 0, 50, 50));
  await drag(page, 0, [[90, 450], [460, 660]]);
  assert.ok((await page.evaluate(() => __app.tools.selection?.ids.length ?? 0)) >= 2, 'Rechteck-Auswahl wählt mehrere Objekte');
});
