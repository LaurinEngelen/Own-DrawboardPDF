import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, shell } from 'electron';
import { open, readFile, realpath, rename, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sanitizeLibrary } from '../src/core/library.js';
import { isPdf, scanPaths } from './scan.js';
import { listOcrLanguages, recognizePng } from './ocr.js';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const FILTER = [{ name: 'PDF-Dokumente', extensions: ['pdf'] }];
let win = null, mayClose = false;
/** Der Renderer darf nur Pfade überschreiben, die der Nutzer selbst geöffnet oder per Dialog gewählt hat. */
const granted = new Set();
/** Pfade, die über die Bibliothek geöffnet werden dürfen: vom Nutzer importiert oder früher gespeichert. */
const listed = new Set();

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

const pdfFromArgv = (argv) => argv.slice(1).find((a) => !a.startsWith('-') && isPdf(a));
async function readGranted(path) {
  const p = resolve(path);
  if (!isPdf(p) || !(await stat(p)).isFile()) throw new Error('Keine PDF-Datei');
  granted.add(p); listed.add(p);
  return { path: p, name: basename(p), bytes: new Uint8Array(await readFile(p)) };
}
/** Atomar: erst vollständig in Nachbardatei schreiben, dann ersetzen – ein Absturz zerstört nie das Original. */
async function writeAtomic(path, bytes) {
  const target = await realpath(path).catch(() => path), tmp = join(dirname(target), `.${basename(target)}.${process.pid}.tmp`);
  try {
    const fh = await open(tmp, 'w');
    try { await fh.writeFile(bytes); await fh.sync(); } finally { await fh.close(); }
    await rename(tmp, target);
  } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
}

ipcMain.handle('open', async (_e, { multi = false } = {}) => {
  const r = await dialog.showOpenDialog(win, { filters: FILTER, properties: multi ? ['openFile', 'multiSelections'] : ['openFile'] });
  return Promise.all(r.filePaths.map(readGranted));
});
ipcMain.handle('open-listed', (_e, path) => { if (!listed.has(path)) throw new Error('Diese Datei gehört nicht zur Bibliothek.'); return readGranted(path); });

// ---------- Bibliothek ----------
const libraryFile = () => join(app.getPath('userData'), 'bibliothek.json');
ipcMain.handle('library-load', async () => {
  let text; try { text = await readFile(libraryFile(), 'utf8'); } catch { return sanitizeLibrary(null); }
  let raw; try { raw = JSON.parse(text); } catch { await rename(libraryFile(), `${libraryFile()}.defekt`).catch(() => {}); return sanitizeLibrary(null); }
  const lib = sanitizeLibrary(raw); for (const i of lib.items) listed.add(i.path);
  return lib;
});
ipcMain.handle('library-save', (_e, raw) => { const lib = sanitizeLibrary(raw); lib.items = lib.items.filter((i) => listed.has(i.path)); return writeAtomic(libraryFile(), JSON.stringify(lib)); });
async function importPaths(paths) { const r = await scanPaths(paths); for (const f of r.files) listed.add(f.path); return r; }
ipcMain.handle('library-pick', async (_e, kind) => { // Windows erlaubt Dateien und Ordner nicht im selben Dialog
  const r = await dialog.showOpenDialog(win, kind === 'folders' ? { title: 'Ordner hinzufügen', properties: ['openDirectory', 'multiSelections'] } : { title: 'PDFs hinzufügen', filters: FILTER, properties: ['openFile', 'multiSelections'] });
  return r.canceled ? null : importPaths(r.filePaths);
});
ipcMain.handle('library-dropped', (_e, paths) => importPaths(paths));
ipcMain.handle('open-dropped', (_e, path) => readGranted(path));
ipcMain.handle('ocr-recognize', (_e, opts) => recognizePng(opts?.bytes, opts?.lang));
ipcMain.handle('ocr-languages', () => listOcrLanguages());
ipcMain.handle('save', async (_e, { path, name, bytes }) => {
  if (!path || !granted.has(path)) {
    const r = await dialog.showSaveDialog(win, { defaultPath: basename(String(name || 'Dokument.pdf')), filters: FILTER });
    if (r.canceled) return null;
    path = isPdf(r.filePath) ? r.filePath : `${r.filePath}.pdf`;
    granted.add(path); listed.add(path);
  }
  await writeAtomic(path, bytes);
  return { path, name: basename(path) };
});
ipcMain.handle('initial', async () => { const p = pdfFromArgv(process.argv); return p ? readGranted(p).catch(() => null) : null; });
ipcMain.on('close-confirmed', () => { mayClose = true; win?.close(); });
ipcMain.on('fullscreen', () => win?.setFullScreen(!win.isFullScreen()));

app.on('second-instance', async (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore(); win.focus();
  const p = pdfFromArgv(argv); if (p) { const f = await readGranted(p).catch(() => null); if (f) win.webContents.send('open-file', f); }
});
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
});
app.on('window-all-closed', () => app.quit());

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const p = normalize(join(DIST, decodeURIComponent(new URL(req.url).pathname)));
    if (!p.startsWith(DIST + sep)) return new Response('', { status: 403 });
    return net.fetch(pathToFileURL(p).href);
  });
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 720, minHeight: 480, show: false, autoHideMenuBar: true, icon: fileURLToPath(new URL('../build/icon.png', import.meta.url)), backgroundColor: nativeTheme.shouldUseDarkColors ? '#15171b' : '#f4f5f7',
    webPreferences: { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  win.on('close', (e) => { if (!mayClose) { e.preventDefault(); win.webContents.send('close-request'); } });
  win.webContents.on('render-process-gone', () => { mayClose = true; });
  win.loadURL('app://local/index.html');
});
