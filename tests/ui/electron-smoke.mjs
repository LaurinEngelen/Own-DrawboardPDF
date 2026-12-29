// Startet die echte Electron-App (Hauptprozess, app://-Protokoll, Preload, atomares Speichern). Aufruf: npm run test:electron
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { _electron } from 'playwright-core';
import { drag, idle, samplePdf } from './helpers.js';
import { inspect } from '../unit/helpers.js';

const dir = await mkdtemp(join(tmpdir(), 'pdfa-')), file = join(dir, 'Skript.pdf'); await writeFile(file, await samplePdf(2));
const headless = process.platform === 'linux' && !process.env.DISPLAY ? ['--ozone-platform=headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] : [];
const start = (...files) => _electron.launch({ executablePath: process.env.ELECTRON_PATH || createRequire(import.meta.url)('electron'), args: [...headless, `--user-data-dir=${join(dir, 'profil')}`, process.env.APP_PATH || process.cwd(), ...files], timeout: 30000 });
let app = await start(file);
try {
  const page = await app.firstWindow(), errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.waitForFunction(() => window.__app?.history?.state.length === 2, null, { timeout: 15000 });
  await page.evaluate(() => { __app.viewer.setZoom(0.6); __app.viewer.goto(0); }); await idle(page);
  assert.ok(await page.evaluate(() => !!__app.viewer.views.get(__app.viewer.pages[0].id).base), 'Seite gerendert');
  await page.keyboard.press('p'); await drag(page, 0, [[100, 300], [300, 300]]); await page.keyboard.press('Control+s'); await page.waitForFunction(() => __app.history.state[0].annots.length === 1 && !__app.history.dirty, null, { timeout: 15000 });
  assert.equal((await inspect(await readFile(file))).pages[0].annots[0].subtype, 'Ink'); assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith('.tmp')), []);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined'); assert.deepEqual(errors, []);

  // Bibliothek: mehrere Ordner über den (ersetzten) Systemdialog importieren, neu starten, daraus öffnen
  const uni = join(dir, 'Uni'); for (const [d, n] of [['Computergrafik/Übungen', 'Blatt 1.pdf'], ['Robotik', 'Kinematik.pdf']]) { await mkdir(join(uni, d), { recursive: true }); await writeFile(join(uni, d, n), await samplePdf(1)); }
  await app.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = async (_w, o) => { globalThis.dialogProps = o.properties; return { canceled: false, filePaths: paths }; }; }, [join(uni, 'Computergrafik'), join(uni, 'Robotik')]);
  await page.click('[data-act=library]'); await page.click('[data-lib=add]'); await page.getByRole('menuitem', { name: /Ganze Ordner/ }).click(); await page.waitForFunction(() => __app.library.lib.items.length === 3);
  assert.deepEqual(await app.evaluate(() => globalThis.dialogProps), ['openDirectory', 'multiSelections']); assert.deepEqual((await page.locator('.fold b').allTextContents()).slice(0, 2), ['Computergrafik', dir.split(/[\\/]/).pop()]);
  await assert.rejects(page.evaluate((p) => window.native.openListed(p), join(dir, 'fremd.pdf')), /gehört nicht zur Bibliothek/); await page.evaluate(() => __app.saved); await app.close();
  app = await start(); const p2 = await app.firstWindow(); await p2.waitForSelector('.fold'); assert.equal(await p2.locator('.recent .card').count(), 1, 'zuletzt geöffnet gemerkt');
  await p2.click('.fold .card >> nth=0'); await p2.click('.nm button'); await p2.waitForFunction(() => window.__app.active?.file.name === 'Blatt 1.pdf' && !__app.showLib);
  await unlink(join(uni, 'Robotik/Kinematik.pdf')); await p2.click('[data-act=library]'); await p2.click('[data-view=list]'); await p2.click('.nm button:has-text("Kinematik")'); await p2.waitForSelector('dialog[open]'); assert.match(await p2.textContent('dialog h2'), /nicht gefunden/); await p2.click('dialog .pri'); await p2.waitForFunction(() => __app.library.lib.items.length === 2);
  console.log('ok – Electron: Datei per Argument geöffnet, gerendert, annotiert, auf Platte gespeichert; Ordner importiert, Bibliothek nach Neustart vorhanden');
} finally { await app.close().catch(() => {}); }
process.exit(0);
