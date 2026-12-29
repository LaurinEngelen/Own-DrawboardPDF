import * as pdfjs from 'pdfjs-dist';
import { buildPdf, readPdf } from '../core/pdfio.js';
import * as P from '../core/pages.js';
import * as L from '../core/lasso.js';
import * as B from '../core/library.js';
import { createAnnotation } from '../core/annotations.js';
import { History } from '../core/history.js';
import { actionFor, SHORTCUTS } from '../core/shortcuts.js';
import { apply, displaySize, invert, pageToDisplay, scaleOf, unionBox } from '../core/geometry.js';
import { findInPage, ocrWordsToItems } from '../core/search.js';
import { sameLayout, Viewer } from './viewer.js';
import { Sidebar } from './sidebar.js';
import { Tools } from './tools.js';
import { openTextEditor } from './texteditor.js';
import { LibraryView } from './libraryview.js';
import { closeMenu, menuBelow, menuOpen, openMenu } from './menu.js';
import { drawAnnotation, images } from './paint.js';
import { dialog, esc, icon, message } from './ui.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.mjs', location.href).href;
const $ = (s) => document.querySelector(s), MB = 1048576;
const asset = (d) => new URL(`pdfjs/${d}/`, location.href).href;
const COLORS = ['#000000', '#e02020', '#1a5fd0', '#1e9a48', '#f08a00', '#ffe600'];
const LABEL = Object.fromEntries(SHORTCUTS.filter((s) => s[1].startsWith('tool:')).map(([k, a, d]) => [a.slice(5), [d, k]]));
const DEFAULTS = {
  limitMB: 256, spareImages: true, fingerDraw: false, theme: 'system',
  tools: { pen: { color: '#000000', width: 1.8 }, highlighter: { color: '#ffe600', width: 14 }, line: { color: '#000000', width: 1.8 }, arrow: { color: '#e02020', width: 2 }, rect: { color: '#1a5fd0', width: 2 }, ellipse: { color: '#1a5fd0', width: 2 }, text: { color: '#000000', width: 14 } },
  favs: [
    { tool: 'pen', color: '#000000', width: 1.8 }, { tool: 'pen', color: '#1a5fd0', width: 1.8 }, { tool: 'pen', color: '#e02020', width: 1.8 },
    { tool: 'highlighter', color: '#ffe600', width: 14 }, { tool: 'highlighter', color: '#1e9a48', width: 14 }, { tool: 'eraser' }, { tool: 'lasso' },
  ],
};
const prefs = structuredClone(DEFAULTS);
try { const s = JSON.parse(localStorage.getItem('prefs')); if (s) { Object.assign(prefs, s); prefs.tools = { ...DEFAULTS.tools, ...s.tools }; } } catch { /* defekte Einstellungen → Standard */ }
const savePrefs = () => localStorage.setItem('prefs', JSON.stringify(prefs));

/** Offene PDFs. Nur `active` hält pdf.js-Dokument, Canvases und Vorschaubilder; Hintergrund-Tabs behalten Dateibytes und Verlauf. */
const docs = []; let active = null, history = null, wanted = null, requests = 0;
let clipboard = [], pageClip = null, srcCount = 0, editor = null, saving = false, showLib = true, ocrBusy = false;
const textCache = new WeakMap();
const findState = { open: false, query: '', hits: [], index: -1, seq: 0 };

const app = {
  tool: 'pan', selbar: $('#selbar'), get settings() { return prefs.tools; }, get fingerDraw() { return prefs.fingerDraw; },
  commitAnnots(pageId, fn) {
    const p = history.state.find((q) => q.id === pageId); if (!p) return;
    commit(P.updatePage(history.state, pageId, { annots: fn(p.annots) }));
  },
  selectionChanged() { app.selbar.hidden = !tools.selection; },
  finishText() { if (!editor) return false; editor.finish(); return true; },
  editText(page, at, existing) {
    if (existing) { at = existing.points[0]; viewer.setHidden([existing.id]); }
    editor = openTextEditor({
      host: $('#view'), viewer, page, at, existing, style: { ...prefs.tools.text, size: prefs.tools.text.width },
      onStyle: ({ size, ...st }) => { prefs.tools.text = { ...st, width: size }; savePrefs(); chrome(); },
      onDone: (a) => {
        editor = null; viewer.hidden = new Set();
        if (a === undefined || (!a && !existing)) { viewer.update(); return; }
        app.commitAnnots(page.id, (l) => (!existing ? [...l, a] : a ? l.map((q) => (q.id === existing.id ? a : q)) : l.filter((q) => q.id !== existing.id)));
      },
    });
  },
  radial: (x, y) => openRadial(x, y),
  pickAnnots(pageId, ids) { setTool('select'); tools.select({ pageId, ids }); },
  contextMenu: (page, at, x, y) => openMenu(x, y, pageMenu(page, at), { onError: fail }),
};
const viewer = new Viewer({ scroller: $('#scroller'), stage: $('#stage'), live: $('#live'), limit: prefs.limitMB * MB, onChange: () => refresh() });
viewer.spareImages = prefs.spareImages;
const tools = new Tools(viewer, $('#overlay'), app);
const sidebar = new Sidebar($('#thumbs'), viewer, {
  onGoto: (i) => viewer.goto(i), onSelect: () => {},
  onMove: (ids, target) => { app.finishText(); commit(P.movePages(history.state, ids, target)); },
});
images.onReady = () => viewer.redrawInk();

// ---------- Zustand ----------
function commit(next) { history.commit(next); sync(); }
function sync() {
  const structural = !sameLayout(history.state, viewer.pages);
  viewer.setPages(history.state);
  if (structural) { tools.textSel = null; sidebar.sync(history.state); viewer.update(); }
  const sel = tools.selection;
  if (sel) { const p = viewer.pages.find((q) => q.id === sel.pageId), ids = p ? sel.ids.filter((id) => p.annots.some((a) => a.id === id)) : []; tools.select(ids.length ? { ...sel, ids } : null); }
  chrome();
}
function chrome() {
  document.title = `${history?.dirty ? '● ' : ''}${active ? active.file.name + ' – ' : ''}DrawboardPDF`;
  drawTabs();
  for (const b of document.querySelectorAll('[data-act]')) {
    const a = b.dataset.act;
    if (a.startsWith('tool:')) b.classList.toggle('on', a === `tool:${app.tool}`);
    if (a === 'library') { b.classList.toggle('on', showLib); b.setAttribute('aria-pressed', showLib); }
    if (a === 'dark') b.classList.toggle('on', viewer.dark);
    if (a === 'ruler' || a === 'setsquare') b.classList.toggle('on', tools.ruler?.kind === a);
    if (a === 'undo') b.disabled = !history?.canUndo; if (a === 'redo') b.disabled = !history?.canRedo;
  }
  const s = prefs.tools[app.tool], c = $('#color'), w = $('#width');
  c.disabled = w.disabled = !s; if (s) { c.value = s.color; w.max = app.tool === 'text' ? 60 : app.tool === 'highlighter' ? 40 : 12; w.min = app.tool === 'text' ? 6 : 0.4; w.value = s.width; $('#wval').textContent = `${s.width} pt`; }
  for (const b of document.querySelectorAll('#bar .sw')) b.classList.toggle('on', b.dataset.color === s?.color);
}
function refresh() {
  tools?.refresh(); editor?.place(); sidebar?.current(viewer.current);
  $('#st-page').textContent = viewer.pages.length ? `Seite ${viewer.current + 1} / ${viewer.pages.length}` : '';
  $('#st-info').textContent = viewer.pages.length ? `${Math.round(viewer.zoom * 100)} %${tools?.ruler ? ' · Mausrad über dem Lineal dreht (Umschalt: 0,1°)' : ''}` : '';
  $('#st-mem').textContent = `Seitencache ${Math.round(viewer.cache.bytes / MB)} / ${Math.round(viewer.cache.limit / MB)} MB`;
}
const currentPage = () => viewer.pages[viewer.current];
const targetIds = () => (sidebar.selected.size ? [...sidebar.selected] : [currentPage().id]);

// ---------- Dateien ----------
async function pick(multi) {
  if (window.native) return window.native.open({ multi });
  const i = $('#file'); i.multiple = multi; i.value = '';
  return new Promise((ok) => { i.onchange = async () => ok(await Promise.all([...i.files].map(fromFile))); i.oncancel = () => ok([]); i.click(); });
}
const fromFile = async (f) => (window.native ? window.native.openDropped(f) : { name: f.name, path: null, bytes: new Uint8Array(await f.arrayBuffer()) });
/** Liest eine Datei ins Seitenmodell; pdf.js wird erst geladen, wenn der Tab sichtbar wird. */
async function addSource(bytes) {
  const r = await readPdf(bytes), id = `s${++srcCount}`;
  return { id, src: { bytes: r.bytes, doc: null, loading: null }, pages: r.pages.map((p, i) => P.pdfPage(id, i, p)) };
}
async function ensureLoaded(d) {
  await Promise.all([...d.sources.values()].map((src) => {
    if (!src.loading) {
      // pdf.js übergibt den Puffer an den Worker, daher eine Kopie
      const task = pdfjs.getDocument({ data: src.bytes.slice(), cMapUrl: asset('cmaps'), standardFontDataUrl: asset('standard_fonts'), wasmUrl: asset('wasm'), iccUrl: asset('iccs') });
      const p = src.loading = task.promise.then((doc) => { if (src.loading === p) src.doc = doc; else task.destroy(); }, (e) => { if (src.loading === p) { src.loading = null; throw e; } });
    }
    return src.loading;
  }));
}
/** Gibt pdf.js-Dokumente (Worker, Schriften, Kopie der Datei) eines Hintergrund-Tabs frei. */
function suspend(d) { for (const src of d.sources.values()) { src.doc?.loadingTask.destroy(); src.doc = src.loading = null; } }

// ---------- Tabs ----------
const docKey = (f) => (f.path ? B.pathKey(f.path) : f.key ? `key:${f.key}` : null);
const findDoc = (f) => { const k = docKey(f); return k && docs.find((d) => docKey(d.file) === k); };
async function activate(d, { keepLibrary = false } = {}) {
  const request = ++requests; wanted = d;
  if (d !== active) {
    await ensureLoaded(d);
    if (request !== requests || !docs.includes(d)) { if (wanted !== d && d !== active) suspend(d); return; }
    app.finishText(); if (tools.busy) tools.abort(); closeRadial(); closeFind();
    const old = active; if (old) old.view = { zoom: viewer.zoom, left: viewer.scroller.scrollLeft, top: viewer.scroller.scrollTop };
    active = d; history = d.history; tools.select(null); sidebar.selected.clear(); viewer.reset(d.sources);
    if (d.view) viewer.zoom = d.view.zoom;
    sync();
    if (d.view) { viewer.scroller.scrollLeft = d.view.left; viewer.scroller.scrollTop = d.view.top; viewer.update(); } else viewer.fitWidth();
    if (old && docs.includes(old)) suspend(old);
  }
  if (!keepLibrary) showLibrary(false); else chrome();
}
async function addDoc(f, pages, sources, primary, background = false) {
  const d = { file: { name: f.name, path: f.path ?? null, key: f.key }, history: new History(pages), sources, primary, view: null };
  docs.push(d); if (background) { drawTabs(); return d; }
  try { await activate(d); } catch (e) { docs.splice(docs.indexOf(d), 1); drawTabs(); throw e; } return d;
}
/** Öffnet Dateien als Tabs; bereits offene werden nur nach vorn geholt. */
async function openFiles(list) {
  const errors = []; let lib = library.lib, first = null;
  for (const f of list.filter(Boolean)) {
    try {
      // Nur der erste Tab wird sofort geladen, weitere erst beim Anklicken
      let d = findDoc(f); if (!d) { const s = await addSource(f.bytes); d = findDoc(f) ?? await addDoc(f, s.pages, new Map([[s.id, s.src]]), s.id, !!first); }
      if (!first) await activate(d);
      first ??= d; const path = f.path ?? f.key; if (path) lib = B.markOpened(lib, { path, name: f.name, size: f.bytes?.length });
    } catch (e) { console.warn(e); errors.push(`${f.name}: ${e.message}`); }
  }
  if (lib !== library.lib) library.update(lib);
  if (errors.length) await message('Nicht alle Dateien konnten geöffnet werden', errors.join('\n'));
}
async function closeDoc(d) {
  if (!d || !(await confirmDiscard(d))) return false;
  const i = docs.indexOf(d); if (i < 0) return true; docs.splice(i, 1); const next = docs[i] ?? docs[i - 1];
  if (d === active) {
    const keepLibrary = showLib;
    if (next) await activate(next, { keepLibrary });
    if (!docs.length) { app.finishText(); closeFind(); active = history = null; tools.select(null); viewer.reset(new Map()); viewer.setPages([]); sidebar.sync([]); showLibrary(true); }
  } else if (wanted === d) requests++;
  suspend(d); chrome(); if (showLib) library.render(); return true;
}
const stepTab = (n) => { if (docs.length) return activate(docs[(docs.indexOf(active) + n + docs.length) % docs.length]); };
function showLibrary(on) {
  on ||= !active; if (on) { app.finishText(); closeRadial(); closeFind(); if (!showLib) library.render(); }
  showLib = on; $('#library').hidden = !on; for (const el of document.querySelectorAll('#bar,main,#status')) el.inert = on;
  if (!on && $('#library').contains(document.activeElement)) document.activeElement.blur(); chrome();
}
let tabSig = '';
function drawTabs() {
  const sig = JSON.stringify([showLib, docs.indexOf(active), docs.map((d) => [d.file.name, d.history.dirty])]); if (sig === tabSig) return; tabSig = sig;
  const box = $('#tablist'); box.innerHTML = '';
  for (const d of docs) {
    const on = d === active && !showLib, t = document.createElement('div'); t.className = `tab${on ? ' on' : ''}${d.history.dirty ? ' dirty' : ''}`;
    t.innerHTML = `<button role="tab" aria-selected="${on}" title="${esc(d.file.path ?? d.file.name)}">${icon('file')}<span>${esc(d.file.name.replace(/\.pdf$/i, ''))}</span></button><button class="x" title="Tab schließen" aria-label="${esc(d.file.name)} schließen">${icon('close')}</button>`;
    const [open, x] = t.children; open.onclick = () => activate(d).catch(fail); x.onclick = () => closeDoc(d).catch(fail);
    t.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closeDoc(d).catch(fail); } }; t.onmousedown = (e) => { if (e.button === 1) e.preventDefault(); }; // mittlere Taste: kein Autoscroll
    box.append(t); if (on) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  fitTabs();
}
function fitTabs() { const b = $('#tablist'); $('#tab-more').hidden = docs.length < 2 || b.scrollWidth <= b.clientWidth + 1; }
new ResizeObserver(fitTabs).observe($('#tablist'));
$('#tablist').addEventListener('wheel', (e) => { $('#tablist').scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
const tabMenu = () => docs.map((d) => ({ label: `${d.history.dirty ? '● ' : ''}${d.file.name}`, icon: 'file', checked: d === active, run: () => activate(d), aside: { icon: 'close', title: 'Tab schließen', run: () => closeDoc(d) } }));

const sourceBytes = (d = active) => new Map([...d.sources].map(([k, v]) => [k, v.bytes]));
async function writeOut(bytes, f) {
  if (window.native) return window.native.save({ name: f.name, path: f.path, bytes });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); a.download = f.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000); return { ...f };
}
async function save(as = false) {
  if (saving) return false; saving = true;
  try {
    app.finishText(); const d = active, state = d.history.state;
    const r = await writeOut(await buildPdf({ pages: state, sources: sourceBytes(d), primary: d.primary }), { ...d.file, path: as ? null : d.file.path });
    if (!r) return false;
    d.file = r; d.history.markSaved(state); if (r.path) library.update(B.markOpened(library.lib, { path: r.path, name: r.name })); chrome(); return true;
  } finally { saving = false; }
}
async function confirmDiscard(d) {
  if (d === active) app.finishText(); if (!d.history.dirty) return true;
  await activate(d); // zeigen, worum es geht
  const r = await dialog('Änderungen speichern?', `<p>„${esc(d.file.name)}“ enthält ungespeicherte Änderungen.</p>`, [['no', 'Verwerfen'], ['yes', 'Speichern', true]]);
  return !!r && (r.value === 'no' || save());
}

// ---------- Bibliothek ----------
const webFiles = new Map(); // Browser-Variante: Dateiobjekte nur für diese Sitzung
const store = window.native ? { load: () => window.native.libraryLoad(), save: (l) => window.native.librarySave(l) }
  : { load: async () => { try { return B.sanitizeLibrary(JSON.parse(localStorage.getItem('library'))); } catch { return B.emptyLibrary(); } }, save: async (l) => localStorage.setItem('library', JSON.stringify(l)) };
let saved = Promise.resolve(), loaded = false;
const library = new LibraryView($('#library'), {
  isOpen: (path) => !!(findDoc({ path }) || findDoc({ key: path })),
  changed: (lib) => { if (loaded) saved = saved.then(() => store.save(lib)).catch((e) => { console.error(e); }); },
  openDialog: () => ACTIONS.open(), newDoc: () => ACTIONS.newDoc(), import: importInto, open: openItems, error: (e) => fail(e),
});
async function openItems(items) {
  const files = [], gone = [];
  for (const i of items) {
    const open = findDoc({ path: i.path }) ?? findDoc({ key: i.path }); if (open) { files.push(open.file); continue; }
    try {
      if (window.native) files.push(await window.native.openListed(i.path));
      else { const f = webFiles.get(i.path); if (!f) throw new Error('nicht verfügbar'); files.push({ name: i.name, path: null, key: i.path, bytes: new Uint8Array(await f.arrayBuffer()) }); }
    } catch (e) { console.warn(e); gone.push(i); }
  }
  await openFiles(files);
  if (gone.length && await dialog('Datei nicht gefunden', `<p>${gone.map((i) => esc(i.path)).join('<br>')}</p><p>Die Datei wurde verschoben, gelöscht oder ist gerade nicht erreichbar.</p>`, [['ok', 'Aus Bibliothek entfernen', true]])) library.update(B.removeItems(library.lib, gone.map((i) => i.id)));
}
async function importInto(kind) {
  if (window.native) return addImported(await window.native.libraryPick(kind));
  const i = $(kind === 'folders' ? '#folder' : '#file'); i.multiple = true; i.value = '';
  const list = await new Promise((ok) => { i.onchange = () => ok([...i.files]); i.oncancel = () => ok([]); i.click(); });
  return addImported({ files: list.filter((f) => /\.pdf$/i.test(f.name)).map((f) => { const path = f.webkitRelativePath || f.name; webFiles.set(path, f); return { path, name: f.name, size: f.size, mtime: f.lastModified, chain: path.split('/').slice(0, -1) }; }) });
}
async function addImported(result) {
  if (!result) return; const { files, truncated, failed = [] } = result;
  if (files.length) { const r = B.addFiles(library.lib, files); library.update(r.library); toast(`${r.added} ${r.added === 1 ? 'PDF' : 'PDFs'} hinzugefügt${r.skipped ? `, ${r.skipped} bereits vorhanden` : ''}`); }
  else if (!failed.length && truncated !== undefined) toast('Keine neuen PDFs gefunden');
  if (truncated) await message('Import begrenzt', 'Der Ordner enthält sehr viele Dateien. Es wurden die ersten 5000 PDFs übernommen; füge weitere Unterordner einzeln hinzu.');
  if (failed.length) await message('Nicht lesbar', failed.join('\n'));
}
let toastTimer = 0;
function toast(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }
async function append(files, index) {
  const d = active, added = [];
  for (const f of files) { const s = await addSource(f.bytes); d.sources.set(s.id, s.src); added.push(...s.pages); }
  if (added.length) await insertInto(d, index ?? d.history.state.length, added);
}

/** Fügt Seiten ein; während des Ladens darf der Nutzer den Tab gewechselt haben. */
async function insertInto(d, index, pages) {
  if (d === active) { await ensureLoaded(d); if (d !== active) suspend(d); }
  d.history.commit(P.insertPages(d.history.state, index, pages)); if (d === active) sync(); else chrome();
}

// ---------- Dialoge ----------
const opts = (o) => Object.entries(o).map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
async function insertDialog() {
  const cur = currentPage(), i = viewer.current;
  const r = await dialog('Notizseite einfügen', `<label>Vorlage<select name="t">${opts(P.TEMPLATES)}</select></label><label>Format<select name="f">${opts({ same: 'Wie aktuelle Seite', a4: 'A4 hoch', a4l: 'A4 quer' })}</select></label><label>Position<select name="p">${opts({ after: 'Nach aktueller Seite', before: 'Vor aktueller Seite', end: 'Am Ende' })}</select></label><label>Anzahl<input name="n" type="number" value="1" min="1" max="100"></label>`,
    [['ok', 'Einfügen', true]], (d) => { if (!(+d.n >= 1 && +d.n <= 100)) throw new Error('Anzahl muss zwischen 1 und 100 liegen.'); });
  if (!r) return; const d = r.form, size = d.f === 'same' ? displaySize(cur) : d.f === 'a4' ? P.A4 : { width: P.A4.height, height: P.A4.width };
  const at = d.p === 'after' ? i + 1 : d.p === 'before' ? i : history.state.length;
  commit(P.insertPages(history.state, at, Array.from({ length: Math.round(+d.n) }, () => P.blankPage(d.t, size)))); viewer.goto(at);
}
async function mergeDialog() {
  const files = await pick(true); if (!files.length) return;
  const r = await dialog('PDF anhängen', `<p>${files.map((f) => esc(f.name)).join('<br>')}</p><label>Position<select name="p">${opts({ end: 'Am Ende', after: 'Nach aktueller Seite' })}</select></label>`, [['ok', 'Zusammenführen', true]]);
  if (r) await append(files, r.form.p === 'after' ? viewer.current + 1 : undefined);
}
async function splitDialog() {
  const n = history.state.length, sel = sidebar.selected, preset = sel.size ? history.state.flatMap((p, i) => (sel.has(p.id) ? [i + 1] : [])).join(', ') : `1-${n}`;
  const r = await dialog('Seitenbereich als neues PDF', `<label>Seiten<input name="r" value="${preset}" placeholder="1-3, 5, 8-"></label><label>Anmerkungen einbrennen<input type="checkbox" name="flat"></label>`, [['ok', 'Exportieren', true]], (d) => P.parseRanges(d.r, n));
  if (!r) return;
  const bytes = await buildPdf({ pages: r.extra.map((i) => history.state[i]), sources: sourceBytes(), flatten: !!r.form.flat });
  await writeOut(bytes, { name: active.file.name.replace(/\.pdf$/i, '') + '-Auszug.pdf', path: null });
}
async function settingsDialog() {
  const r = await dialog('Einstellungen', `<label>Erscheinungsbild<select name="th">${Object.entries({ system: 'Wie System', light: 'Hell', dark: 'Dunkel' }).map(([v, l]) => `<option value="${v}"${prefs.theme === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label><label>Obergrenze Seitencache (MB)<input name="mb" type="number" min="64" max="4096" step="32" value="${prefs.limitMB}"></label><label>Bilder im Lesemodus nicht invertieren<input type="checkbox" name="sp" ${prefs.spareImages ? 'checked' : ''}></label><label>Mit dem Finger zeichnen<input type="checkbox" name="fd" ${prefs.fingerDraw ? 'checked' : ''}></label>`,
    [['reset', 'Favoriten zurücksetzen'], ['ok', 'Übernehmen', true]], (d) => { if (!(+d.mb >= 64 && +d.mb <= 4096)) throw new Error('64 bis 4096 MB'); });
  if (!r) return; if (r.value === 'reset') { prefs.favs = structuredClone(DEFAULTS.favs); drawFavs(); }
  Object.assign(prefs, { limitMB: +r.form.mb, spareImages: !!r.form.sp, fingerDraw: !!r.form.fd, theme: r.form.th }); savePrefs(); applyTheme();
  viewer.spareImages = prefs.spareImages; viewer.setLimit(prefs.limitMB * MB);
}
function helpDialog() {
  const g = {}; for (let [k, a, d, grp] of SHORTCUTS) {
    if (a.startsWith('fav:')) { if (a !== 'fav:0') continue; k = '1–9'; d = 'Favorit 1 bis 9'; }
    const l = (g[grp] ??= new Map()); const e = l.get(a) ?? [d, []]; e[1].push(k); l.set(a, e); }
  const name = (k) => k.replace('Ctrl', 'Strg').replace('Shift', 'Umschalt').replace('Delete', 'Entf').replace('Backspace', 'Rücktaste').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('PageDown', 'Bild↓').replace('PageUp', 'Bild↑').replace('Home', 'Pos1').replace(/^End$/, 'Ende');
  return dialog('Tastenkürzel', `<div class="keys">${Object.entries(g).map(([t, l]) => `<section><h3>${t}</h3>${[...l.values()].map(([d, ks]) => `<div><span>${d}</span><span>${ks.map((k) => `<kbd>${esc(name(k))}</kbd>`).join(' ')}</span></div>`).join('')}</section>`).join('')}</div>`, [['close', 'Schließen', true]]);
}

const MM = 72 / 25.4;
async function marginDialog(page) {
  const r = await dialog('Seitenränder erweitern', `<p>Zusätzlicher Platz in Millimetern, aus Sicht der angezeigten Seite.</p>${[['top', 'Oben'], ['right', 'Rechts'], ['bottom', 'Unten'], ['left', 'Links']].map(([k, l]) => `<label>${l}<input name="${k}" type="number" min="0" max="2000" step="any" value="${k === 'right' ? 80 : 0}"></label>`).join('')}<label>Auf alle Seiten anwenden<input type="checkbox" name="all"></label>`,
    [['ok', 'Erweitern', true]], (d) => P.extendMargins(history.state, d.all ? history.state.map((p) => p.id) : [page.id], Object.fromEntries(['top', 'right', 'bottom', 'left'].map((k) => [k, +d[k] * MM]))));
  if (r) { commit(r.extra); showWhole(page); }
}

// ---------- Seitenaktionen (Kontextmenü) ----------
const pageIndex = (page) => history.state.findIndex((p) => p.id === page.id);
const addPage = (page, template) => { const i = pageIndex(page) + 1; commit(P.insertPages(history.state, i, [P.blankPage(template, displaySize(page))])); viewer.goto(i); };
function extend(page, sides, part) {
  const d = displaySize(page), size = { top: d.height, bottom: d.height, left: d.width, right: d.width };
  commit(P.extendMargins(history.state, [page.id], Object.fromEntries(sides.map((s) => [s, size[s] * part]))));
  showWhole(page);
}
/** Ist die Seite durch neue Ränder breiter als das Fenster, wieder auf Breite einpassen – sonst läge der neue Platz außerhalb. */
function showWhole(page) { const i = pageIndex(page); if (viewer.boxes[i]?.w > viewer.scroller.clientWidth) { viewer.goto(i); viewer.fitWidth(); } }
function copyPage(page) { const p = history.state.find((q) => q.id === page.id); pageClip = { page: P.clonePage(p), bytes: p.kind === 'pdf' ? active.sources.get(p.srcId).bytes : null }; toast('Seite kopiert'); }
/** Fügt die kopierte Seite ein – auch in ein anderes PDF. */
async function pastePage(page) {
  if (!pageClip) return; const { page: p, bytes } = pageClip, d = active, i = pageIndex(page) + 1;
  if (bytes && !d.sources.has(p.srcId)) d.sources.set(p.srcId, { bytes, doc: null, loading: null });
  await insertInto(d, i, [P.clonePage(p)]); if (d === active) viewer.goto(i);
}
async function rawPdfText(doc, srcIndex) {
  let byPage = textCache.get(doc);
  if (!byPage) { byPage = new Map(); textCache.set(doc, byPage); }
  if (!byPage.has(srcIndex)) {
    const pdf = await doc.getPage(srcIndex + 1);
    const items = (await pdf.getTextContent()).items.filter((t) => t.str !== undefined);
    const view = pdf.getViewport({ scale: 1, rotation: 0 });
    byPage.set(srcIndex, { items, view });
  }
  return byPage.get(srcIndex);
}
async function pageTextItems(page) {
  const out = [];
  const src = page.kind === 'pdf' && active?.sources.get(page.srcId);
  if (src?.doc) {
    const { items, view } = await rawPdfText(src.doc, page.srcIndex);
    const m = P.pageMargins(page), k = P.contentSize(page).width / view.width;
    for (const t of items) {
      let quad = null;
      if (t.str.trim() && t.width) {
        const [a, b, c, d, e, f] = t.transform, n = Math.hypot(a, b) || 1, u = [(a / n) * t.width, (b / n) * t.width], v = [c, d];
        const at = (s, w) => { const [x, y] = view.convertToViewportPoint(e + u[0] * s + v[0] * w, f + u[1] * s + v[1] * w); return [x * k + m.left, y * k + m.top]; };
        quad = [at(0, -0.22), at(1, -0.22), at(1, 0.88), at(0, 0.88)];
      }
      out.push({ str: t.str, hasEOL: !!t.hasEOL, quad });
    }
  }
  if (page.ocr?.length) out.push(...ocrWordsToItems(page.ocr));
  return out;
}
async function selectPageText(page) {
  const items = await pageTextItems(page);
  const text = items.map((t) => t.str + (t.hasEOL ? '\n' : '')).join('').trim();
  if (!text) { toast('Diese Seite enthält keinen auswählbaren Text'); return; }
  const quads = items.filter((t) => t.str.trim() && t.quad).map((t) => t.quad);
  tools.selectText({ pageId: page.id, text, quads });
}
async function runOcr(pagesList) {
  if (!window.native?.ocrRecognize) throw new Error('OCR ist nur in der Desktop-App verfügbar.');
  if (ocrBusy) { toast('Texterkennung läuft bereits …'); return; }
  const d = active, list = pagesList.filter(Boolean); if (!d || !list.length) return;
  ocrBusy = true;
  try {
    let total = 0;
    const updates = new Map();
    for (let i = 0; i < list.length; i++) {
      const page = list[i], disp = displaySize(page), scale = Math.min(2.5, 2400 / Math.max(disp.width, disp.height));
      toast(`Texterkennung: Seite ${i + 1} / ${list.length} …`);
      let c, mapCorner;
      if (page.kind === 'pdf') {
        const src = d.sources.get(page.srcId); if (!src?.doc) continue;
        const pdfPage = await src.doc.getPage(page.srcIndex + 1);
        const unrotView = pdfPage.getViewport({ scale: 1, rotation: 0 });
        const viewport = pdfPage.getViewport({ scale, rotation: page.rotation });
        const k = P.contentSize(page).width / unrotView.width, m = P.pageMargins(page);
        c = new OffscreenCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        await pdfPage.render({ canvasContext: g, viewport }).promise;
        mapCorner = (px, py) => { const [ux, uy] = viewport.convertToPdfPoint(px, py), [vx, vy] = unrotView.convertToViewportPoint(ux, uy); return [vx * k + m.left, vy * k + m.top]; };
      } else {
        const M = pageToDisplay(page.rotation, page.width, page.height, scale), I = invert(M);
        c = new OffscreenCanvas(Math.max(1, Math.ceil(disp.width * scale)), Math.max(1, Math.ceil(disp.height * scale)));
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.setTransform(...M);
        for (const a of page.annots) drawAnnotation(g, a, false);
        mapCorner = (px, py) => apply(I, px, py);
      }
      const blob = await c.convertToBlob({ type: 'image/png' }); c.width = c.height = 0;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const res = await window.native.ocrRecognize({ bytes });
      const words = [];
      for (const line of res.lines ?? []) {
        const lw = line.words ?? [];
        for (let w = 0; w < lw.length; w++) {
          const wd = lw[w]; if (!wd?.text?.trim() || !(wd.w > 0) || !(wd.h > 0)) continue;
          const pts = [[wd.x, wd.y], [wd.x + wd.w, wd.y], [wd.x + wd.w, wd.y + wd.h], [wd.x, wd.y + wd.h]].map(([px, py]) => mapCorner(px, py));
          const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
          words.push({ text: wd.text, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), ...(w === lw.length - 1 ? { eol: true } : {}) });
        }
      }
      updates.set(page.id, words);
      total += words.length;
    }
    if (!updates.size) return;
    const next = d.history.state.map((p) => (updates.has(p.id) ? { ...p, ocr: updates.get(p.id) } : p));
    d.history.commit(next);
    if (d === active) { sync(); if (findState.open) await updateFind(); } else chrome();
    toast(total ? `Texterkennung abgeschlossen: ${total} ${total === 1 ? 'Wort' : 'Wörter'} erkannt` : 'Kein Text erkannt');
  } finally {
    ocrBusy = false;
  }
}
function openFind() {
  if (!history || showLib) return;
  findState.open = true; $('#findbar').hidden = false;
  const inp = $('#find-input'); inp.focus(); inp.select();
  if (inp.value.trim()) updateFind();
}
function closeFind() {
  findState.open = false; findState.query = ''; findState.hits = []; findState.index = -1; findState.seq++;
  $('#findbar').hidden = true; $('#find-count').textContent = ''; tools.setFindHits(null);
}
function paintFind() {
  $('#find-count').textContent = findState.query.trim() ? (findState.hits.length ? `${findState.index + 1} / ${findState.hits.length}` : '0 Treffer') : '';
  tools.setFindHits(findState.hits.length ? { hits: findState.hits, index: findState.index } : null);
}
function scrollToHit(hit) {
  if (!hit) return;
  const i = history.state.findIndex((p) => p.id === hit.pageId), b = viewer.boxes[i]; if (!b) return;
  const p = history.state[i], M = pageToDisplay(p.rotation, p.width, p.height, viewer.zoom * (96 / 72));
  const ys = hit.quads.flatMap((q) => q.map((c) => apply(M, ...c)[1]));
  const y0 = b.y + Math.min(...ys), y1 = b.y + Math.max(...ys), s = viewer.scroller;
  if (y0 < s.scrollTop + 48 || y1 > s.scrollTop + s.clientHeight - 48) s.scrollTop = Math.max(0, (y0 + y1) / 2 - s.clientHeight / 2);
}
async function updateFind() {
  const q = $('#find-input').value; findState.query = q; const seq = ++findState.seq;
  if (!q.trim() || !active || !history) { findState.hits = []; findState.index = -1; paintFind(); return; }
  const hits = [];
  for (const page of history.state) {
    const items = await pageTextItems(page);
    if (seq !== findState.seq) return;
    for (const h of findInPage(items, q)) hits.push({ pageId: page.id, quads: h.quads });
  }
  if (seq !== findState.seq) return;
  findState.hits = hits; findState.index = hits.length ? 0 : -1;
  paintFind(); if (hits.length) scrollToHit(hits[0]);
}
function stepFind(dir) {
  if (!findState.hits.length) return;
  findState.index = (findState.index + dir + findState.hits.length) % findState.hits.length;
  paintFind(); scrollToHit(findState.hits[findState.index]);
}
/** Bild einfügen: große Fotos werden verkleinert, damit Datei und Arbeitsspeicher schlank bleiben. */
async function insertImage(page, at) {
  const i = $('#image'); i.value = ''; const f = await new Promise((ok) => { i.onchange = () => ok(i.files[0]); i.oncancel = () => ok(null); i.click(); }); if (!f) return;
  let bmp; try { bmp = await createImageBitmap(f); } catch { throw new Error('Das Bild kann nicht gelesen werden (unterstützt: PNG, JPEG, WebP).'); }
  const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s)), c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); bmp.close();
  const blob = await c.convertToBlob(f.type === 'image/jpeg' ? { type: 'image/jpeg', quality: 0.9 } : { type: 'image/png' }); c.width = c.height = 0;
  const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  images.map.set(data, images.map.get(data) ?? null); await images.load(data);
  const cur = history?.state.find((p) => p.id === page.id); if (!cur) return;
  // Aufrecht aus Sicht des Nutzers, höchstens halbe Seitenbreite, vollständig auf der Seite
  const M = viewer.matrix(cur), z = scaleOf(M), I = invert(M), o = apply(M, 0, 0), q = apply(M, cur.width, cur.height), box = [Math.min(o[0], q[0]), Math.min(o[1], q[1]), Math.max(o[0], q[0]), Math.max(o[1], q[1])];
  const k = Math.min((box[2] - box[0]) / 2 / w, (box[3] - box[1]) / 2 / h, z * 0.75), W = w * k, H = h * k, [cx, cy] = apply(M, ...at);
  const x = Math.max(box[0], Math.min(box[2] - W, cx)), y = Math.max(box[1], Math.min(box[3] - H, cy));
  const ann = createAnnotation({ type: 'image', width: 1, data, points: [[x, y], [x + W, y], [x + W, y + H], [x, y + H]].map((p) => apply(I, ...p)) });
  app.commitAnnots(cur.id, (l) => [...l, ann]); app.pickAnnots(cur.id, [ann.id]);
}
const viewCenter = (page) => { const s = viewer.scroller, [x, y] = viewer.toPage(page, s.clientWidth / 2, s.clientHeight / 3); return [Math.max(20, Math.min(page.width - 20, x)), Math.max(20, Math.min(page.height - 20, y))]; };
function pageMenu(page, at) {
  const sel = !!tools.selection, text = !!tools.textSel, only = [page.id];
  return [
    { label: 'Kopieren', icon: 'copy', key: 'Strg+C', disabled: !sel && !text, run: () => run('copy') }, { label: 'Ausschneiden', icon: 'cut', key: 'Strg+X', disabled: !sel, run: () => run('cut') },
    { label: 'Einfügen', icon: 'paste', key: 'Strg+V', disabled: !clipboard.length, run: () => pasteAt(page, at) }, { label: 'Löschen', icon: 'trash', key: 'Entf', disabled: !sel, run: () => run('delete') }, '-',
    { label: 'Textfeld einfügen', icon: 'text', run: () => app.editText(page, at, null) }, { label: 'Bild einfügen …', icon: 'image', run: () => insertImage(page, at) }, '-',
    { label: 'Seite hinzufügen', icon: 'pageAdd', sub: [...Object.entries(P.TEMPLATES).map(([t, label]) => ({ label, run: () => addPage(page, t) })), '-', { label: 'Weitere Optionen …', run: () => { viewer.goto(pageIndex(page)); return insertDialog(); } }] },
    { label: 'Seite kopieren', icon: 'copy', run: () => copyPage(page) }, ...(pageClip ? [{ label: 'Kopierte Seite einfügen', icon: 'paste', run: () => pastePage(page) }] : []),
    { label: 'Seite duplizieren', icon: 'dup', run: () => commit(P.duplicatePages(history.state, only)) }, { label: 'Seite löschen', icon: 'trash', danger: true, disabled: history.state.length < 2, run: () => commit(P.deletePages(history.state, only)) }, '-',
    { label: 'Im Uhrzeigersinn drehen', icon: 'rotate', run: () => commit(P.rotatePages(history.state, only, 90)) }, { label: 'Gegen den Uhrzeigersinn drehen', icon: 'rotateL', run: () => commit(P.rotatePages(history.state, only, -90)) },
    { label: 'Seitenränder erweitern', icon: 'margins', sub: [...[['Rechts', ['right']], ['Unten', ['bottom']], ['Links', ['left']], ['Oben', ['top']]].map(([l, s]) => ({ label: `${l} (+25 %)`, run: () => extend(page, s, 0.25) })), { label: 'Rundum (+10 %)', run: () => extend(page, ['top', 'right', 'bottom', 'left'], 0.1) }, '-', { label: 'Eigene Maße …', run: () => marginDialog(page) }] }, '-',
    { label: 'Alle Anmerkungen auswählen', icon: 'selectAnnots', disabled: !page.annots.length, run: () => app.pickAnnots(page.id, page.annots.map((a) => a.id)) }, { label: 'Gesamten Text auswählen', icon: 'selectText', disabled: page.kind !== 'pdf' && !page.ocr?.length, run: () => selectPageText(page) },
    { label: 'Text erkennen (OCR)', icon: 'selectText', sub: [{ label: 'Diese Seite', run: () => runOcr([page]) }, { label: 'Ganzes Dokument', run: () => runOcr(history.state) }] },
  ];
}

// ---------- Aktionen ----------
const selOp = (fn) => { const s = tools.selection; if (s) app.commitAnnots(s.pageId, (l) => fn(l, s.ids)); };
const toSystem = (text) => navigator.clipboard?.writeText(text).catch((e) => console.warn('Zwischenablage', e));
function copySel() {
  if (tools.textSel) { toSystem(tools.textSel.text); toast('Text kopiert'); return; }
  const s = tools.selection; if (!s) return; clipboard = tools.selPage().annots.filter((a) => s.ids.includes(a.id)); clipboard.from = s.pageId;
  const text = clipboard.filter((a) => a.type === 'text').map((a) => a.text).join('\n'); if (text) toSystem(text); // Text auch für andere Programme
}
function addCopies(page, dx, dy) { const c = L.cloneAnnotations(clipboard, dx, dy); app.commitAnnots(page.id, (l) => [...l, ...c]); app.pickAnnots(page.id, c.map((a) => a.id)); }
/** Einfügen an der Klickstelle (Mitte der kopierten Objekte). */
function pasteAt(page, [x, y]) { if (!clipboard.length) return; const b = clipboard.reduce((u, a) => unionBox(u, L.selectionBBox([a], [a.id])), null); addCopies(page, x - (b.x0 + b.x1) / 2, y - (b.y0 + b.y1) / 2); }
const step = (d) => { const s = prefs.tools[app.tool]; if (!s) return; const big = app.tool === 'text' || app.tool === 'highlighter'; s.width = Math.max(big ? 2 : 0.4, Math.min(60, +(s.width + d * (big ? 1 : 0.4)).toFixed(1))); savePrefs(); chrome(); };
const shift = (d) => {
  const ids = targetIds(), idx = ids.map((id) => history.state.findIndex((p) => p.id === id)), lo = Math.min(...idx), hi = Math.max(...idx);
  if ((d < 0 && lo === 0) || (d > 0 && hi === history.state.length - 1)) return;
  commit(P.movePages(history.state, ids, d < 0 ? lo - 1 : hi + 2)); viewer.goto(history.state.findIndex((p) => p.id === ids[0]));
};
const ACTIONS = {
  open: async () => openFiles(await pick(true)), save: () => save(), saveAs: () => save(true),
  newDoc: () => { const names = new Set(docs.map((d) => d.file.name)); let k = 1, name = 'Notizbuch.pdf'; while (names.has(name)) name = `Notizbuch ${++k}.pdf`; return addDoc({ name, path: null }, [P.blankPage('lined')], new Map(), null); },
  library: () => showLibrary(!showLib), closeTab: () => closeDoc(active), nextTab: () => stepTab(1), prevTab: () => stepTab(-1),
  newTab: () => menuBelow($('#tab-new'), [{ label: 'PDF öffnen …', icon: 'open', key: 'Strg+O', run: () => run('open') }, { label: 'Neues Notizbuch', icon: 'notebook', run: () => run('newDoc') }, { label: 'Aus Bibliothek wählen', icon: 'library', run: () => showLibrary(true) }], { onError: fail }),
  tabMenu: () => menuBelow($('#tab-more'), tabMenu(), { onError: fail }), favs: () => { $('#favs').hidden = !$('#favs').hidden; }, insertImage: () => insertImage(currentPage(), viewCenter(currentPage())),
  theme: () => { prefs.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; savePrefs(); applyTheme(); },
  exportFlat: async () => { await writeOut(await buildPdf({ pages: history.state, sources: sourceBytes(), primary: active.primary, flatten: true }), { name: active.file.name.replace(/\.pdf$/i, '') + '-reduziert.pdf', path: null }); },
  undo: () => { if (history.undo()) sync(); }, redo: () => { if (history.redo()) sync(); },
  copy: copySel, cut: () => { copySel(); selOp(L.deleteSelection); },
  paste: () => { if (!clipboard.length) return; const p = currentPage(), off = clipboard.from === p.id ? 14 : 0; addCopies(p, off, off); },
  duplicate: () => { const s = tools.selection; if (!s) return; const r = L.duplicateSelection(tools.selPage().annots, s.ids); app.commitAnnots(s.pageId, () => r.annots); tools.select({ pageId: s.pageId, ids: r.ids }); },
  selectAll: () => { const p = currentPage(); setTool('select'); tools.select(p.annots.length ? { pageId: p.id, ids: p.annots.map((a) => a.id) } : null); },
  delete: () => selOp(L.deleteSelection),
  escape: () => {
    const hadOverlay = !$('#radial').hidden || !$('#favs').hidden || findState.open || tools.busy || !!tools.selection || !!tools.textSel;
    closeRadial(); closeFind(); $('#favs').hidden = true; if (tools.busy) tools.abort(); tools.select(null);
    if (!hadOverlay && app.tool !== 'pan') setTool('pan');
  },
  thinner: () => step(-1), thicker: () => step(1), radial: () => openRadial(...tools.pointer),
  ruler: () => { tools.toggleRuler('ruler'); chrome(); }, setsquare: () => { tools.toggleRuler('setsquare'); chrome(); }, rulerCCW: () => tools.turnRuler(-1), rulerCW: () => tools.turnRuler(1),
  rotateCW: () => commit(P.rotatePages(history.state, targetIds(), 90)), rotateCCW: () => commit(P.rotatePages(history.state, targetIds(), -90)), rotate180: () => commit(P.rotatePages(history.state, targetIds(), 180)),
  insertPage: insertDialog, merge: mergeDialog, split: splitDialog, deletePage: () => commit(P.deletePages(history.state, targetIds())), dupPage: () => commit(P.duplicatePages(history.state, targetIds())),
  pageUp: () => shift(-1), pageDown: () => shift(1),
  zoomIn: () => viewer.setZoom(viewer.zoom * 1.2), zoomOut: () => viewer.setZoom(viewer.zoom / 1.2), fitWidth: () => viewer.fitWidth(),
  dark: () => { viewer.dark = !viewer.dark; document.body.classList.toggle('reading', viewer.dark); viewer.update(); chrome(); },
  find: openFind,
  sidebar: () => document.body.classList.toggle('noside'), fullscreen: () => (window.native ? window.native.fullscreen() : document.documentElement.requestFullscreen()),
  nextPage: () => viewer.goto(viewer.current + 1), prevPage: () => viewer.goto(viewer.current - 1), firstPage: () => viewer.goto(0), lastPage: () => viewer.goto(viewer.pages.length - 1),
  help: helpDialog, settings: settingsDialog,
};
/** Aktionen, die auch ohne sichtbares Dokument (in der Bibliothek) erlaubt sind. */
const NO_DOC = new Set(['open', 'newDoc', 'help', 'settings', 'fullscreen', 'library', 'newTab', 'tabMenu', 'nextTab', 'prevTab', 'theme']);
const fail = async (e) => { console.error(e); await message('Fehler', e.message); };
async function run(a) {
  if ((showLib || !history) && !NO_DOC.has(a)) return;
  try {
    if (a.startsWith('tool:')) setTool(a.slice(5)); else if (a.startsWith('fav:')) useFav(prefs.favs[+a.slice(4)]);
    else { if (a !== 'escape') app.finishText(); await ACTIONS[a](); }
  } catch (e) { await fail(e); }
}
function setTool(t) { app.tool = t; if (t !== 'lasso' && t !== 'select') tools.select(null); viewer.scroller.style.cursor = { pan: 'grab', select: 'default', lasso: 'default', text: 'text', eraser: 'cell' }[t] ?? 'crosshair'; chrome(); }
function setColor(c) { if (tools.selection) selOp((l, ids) => L.recolorSelection(l, ids, c)); else if (prefs.tools[app.tool]) { prefs.tools[app.tool].color = c; savePrefs(); } chrome(); }

// ---------- Favoriten & Radial-Menü ----------
function useFav(f) { if (!f) return; if (f.color && prefs.tools[f.tool]) { prefs.tools[f.tool] = { ...prefs.tools[f.tool], color: f.color, width: f.width }; savePrefs(); } setTool(f.tool); }
const favHtml = (f) => `${icon(f.tool)}${f.color ? `<span class="dot" style="background:${esc(f.color)};height:${Math.max(2, Math.min(9, f.width / 1.6))}px"></span>` : ''}`;
const favTitle = (f) => `${LABEL[f.tool]?.[0] ?? f.tool}${f.width ? ` ${f.width} pt` : ''}`;
function drawFavs() {
  const box = $('#favs'); box.innerHTML = '';
  prefs.favs = prefs.favs.filter((f) => LABEL[f.tool] && (!f.color || /^#[0-9a-f]{6}$/i.test(f.color)));
  prefs.favs.forEach((f, i) => {
    const b = document.createElement('button'); b.className = 'fav'; b.draggable = true; b.innerHTML = `${favHtml(f)}<small>${i < 9 ? i + 1 : ''}</small>`; b.title = `${favTitle(f)} – ziehen: sortieren, Rechtsklick: entfernen`;
    b.onclick = () => { box.hidden = true; run(`fav:${i}`); };
    b.oncontextmenu = (e) => { e.preventDefault(); prefs.favs.splice(i, 1); savePrefs(); drawFavs(); };
    b.ondragstart = (e) => { e.dataTransfer.setData('text/x-fav', String(i)); }; b.ondragover = (e) => { if (e.dataTransfer.types.includes('text/x-fav')) e.preventDefault(); };
    b.ondrop = (e) => { const from = e.dataTransfer.getData('text/x-fav'); if (from === '') return; e.preventDefault(); e.stopPropagation(); prefs.favs.splice(i, 0, ...prefs.favs.splice(+from, 1)); savePrefs(); drawFavs(); };
    box.append(b);
  });
  const add = document.createElement('button'); add.innerHTML = icon('plus'); add.title = 'Aktuelles Werkzeug als Favorit speichern'; add.id = 'fav-add';
  add.onclick = () => { const { color, width } = prefs.tools[app.tool] ?? {}; prefs.favs.push({ tool: app.tool, color, width }); savePrefs(); drawFavs(); }; box.append(add);
}
function closeRadial() { $('#radial').hidden = true; }
function openRadial(x, y) {
  if (!history) return; const r = $('#radial'); r.innerHTML = ''; r.hidden = false;
  const items = [...prefs.favs.slice(0, 9).map((f, i) => [favHtml(f), favTitle(f), `fav:${i}`]), [icon('undo'), 'Rückgängig', 'undo'], [icon('ruler'), 'Lineal', 'ruler'], [icon('reading'), 'Lesemodus', 'dark']];
  const R = Math.max(74, items.length * 8.6), pad = R + 28; r.style.left = `${Math.max(pad, Math.min(innerWidth - pad, x))}px`; r.style.top = `${Math.max(pad, Math.min(innerHeight - pad, y))}px`;
  items.forEach(([html, title, act], i) => {
    const a = (i / items.length) * 2 * Math.PI - Math.PI / 2, b = document.createElement('button'); b.className = 'fav'; b.innerHTML = html; b.title = title;
    b.style.left = `${Math.cos(a) * R}px`; b.style.top = `${Math.sin(a) * R}px`; b.onclick = () => { closeRadial(); run(act); }; r.append(b);
  });
}
addEventListener('pointerdown', (e) => { if (!$('#radial').hidden && !e.target.closest('#radial')) closeRadial(); if (!$('#favs').hidden && !e.target.closest('#favs,[data-act=favs]')) $('#favs').hidden = true; }, true);

// ---------- Erscheinungsbild ----------
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : systemDark.matches ? 'dark' : 'light'; document.documentElement.dataset.theme = t;
  $('#theme').innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); $('#theme').title = t === 'dark' ? 'Helles Design' : 'Dunkles Design'; $('#theme').setAttribute('aria-label', $('#theme').title);
}
systemDark.addEventListener('change', applyTheme);

// ---------- Aufbau ----------
const btn = (act, ic, title) => { const k = SHORTCUTS.find((s) => s[1] === act)?.[0]; return `<button data-act="${act}" title="${title}${k ? ` (${k.replace('Ctrl', 'Strg').replace('Shift', 'Umschalt')})` : ''}" aria-label="${title}">${icon(ic)}</button>`; };
$('#home').innerHTML = btn('library', 'library', 'Start / Bibliothek');
$('#tab-tools').innerHTML = [btn('newTab', 'plus', 'Neuer Tab').replace('<button', '<button id="tab-new"'), btn('tabMenu', 'down', 'Alle Tabs').replace('<button', '<button id="tab-more" hidden')].join('');
$('#app-tools').innerHTML = ['<button id="theme" data-act="theme"></button>', btn('settings', 'gear', 'Einstellungen'), btn('help', 'help', 'Tastenkürzel')].join('');
$('#bar').innerHTML = [
  btn('sidebar', 'side', 'Seitenleiste'), btn('save', 'save', 'Speichern'), '<span class="sep"></span>', btn('undo', 'undo', 'Rückgängig'), btn('redo', 'redo', 'Wiederholen'), '<span class="sep"></span>',
  ...Object.entries(LABEL).map(([t, [d]]) => btn(`tool:${t}`, t, d)), btn('insertImage', 'image', 'Bild einfügen'), btn('favs', 'star', 'Favoriten (1–9)'), '<span class="sep"></span>',
  ...COLORS.map((c) => `<button class="sw" data-color="${c}" style="background:${c}" aria-label="Farbe ${c}"></button>`), '<input type="color" id="color" aria-label="Eigene Farbe"><input type="range" id="width" step="0.2" aria-label="Strichstärke"><span id="wval"></span><span class="sep"></span>',
  btn('ruler', 'ruler', 'Lineal'), btn('setsquare', 'setsquare', 'Geodreieck / Winkelmesser'), btn('dark', 'reading', 'Lesemodus (dunkle Seiten)'), btn('find', 'search', 'Im Dokument suchen'), '<span class="sep"></span>', btn('zoomOut', 'zoomOut', 'Verkleinern'), btn('fitWidth', 'fit', 'An Breite anpassen'), btn('zoomIn', 'zoomIn', 'Vergrößern'),
].join('');
$('#sidebar-actions').innerHTML = [btn('insertPage', 'pageAdd', 'Notizseite einfügen'), btn('dupPage', 'dup', 'Seite duplizieren'), btn('rotateCCW', 'rotateL', '90° links'), btn('rotateCW', 'rotate', '90° rechts'), '<button data-act="rotate180" title="180° drehen">180°</button>', btn('deletePage', 'trash', 'Seite löschen'), btn('merge', 'merge', 'PDF anhängen'), btn('split', 'split', 'Bereich exportieren')].join('');
app.selbar.innerHTML = [btn('duplicate', 'dup', 'Duplizieren'), btn('delete', 'trash', 'Löschen'), '<span class="sep"></span>', ...COLORS.map((c) => `<button class="sw" data-color="${c}" style="background:${c}" aria-label="Umfärben ${c}"></button>`)].join('');
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act],[data-color]'); if (!b) return; b.blur();
  if (b.dataset.act) {
    const a = b.dataset.act;
    if (!showLib && history && a.startsWith('tool:') && app.tool === a.slice(5) && app.tool !== 'pan') setTool('pan');
    else run(a);
  } else if (history && !showLib) setColor(b.dataset.color);
});
$('#color').oninput = (e) => { if (!tools.selection) setColor(e.target.value); }; $('#color').onchange = (e) => { if (tools.selection) setColor(e.target.value); };
$('#width').oninput = (e) => { const s = prefs.tools[app.tool]; if (s) { s.width = +e.target.value; savePrefs(); chrome(); } };
$('#findbar [data-find=prev]').innerHTML = icon('down');
$('#findbar [data-find=next]').innerHTML = icon('down');
$('#findbar [data-find=close]').innerHTML = icon('close');
$('#find-input').addEventListener('input', () => { updateFind().catch(fail); });
$('#findbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-find]'); if (!b) return;
  if (b.dataset.find === 'prev') stepFind(-1);
  else if (b.dataset.find === 'next') stepFind(1);
  else closeFind();
});
addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || menuOpen()) return;
  const typing = e.target.matches('#lib-search'), finding = e.target.matches('#find-input');
  if (typing && e.key === 'Escape') { library.setSearch(''); library.render(); return; }
  if (finding && e.key === 'Escape') { e.preventDefault(); closeFind(); return; }
  if (finding && e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); return; }
  if (!(typing && e.ctrlKey && /^(l|w|o|tab)$/i.test(e.key)) && !(finding && e.ctrlKey && /^f$/i.test(e.key)) && e.target.matches('textarea,input:not([type=range]):not([type=color]):not([type=checkbox])')) return;
  const a = actionFor(e); if (!a || (showLib && !NO_DOC.has(a))) return; e.preventDefault();
  if (tools.busy && a !== 'escape') return; // laufender Strich darf nicht durch Undo & Co. überholt werden
  run(a);
});
addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', async (e) => {
  if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); closeMenu();
  const all = [...e.dataTransfer.files], pdfs = all.filter((f) => /\.pdf$/i.test(f.name)), onSide = !showLib && e.target.closest('#side');
  try {
    if (showLib && (all.length > 1 || !pdfs.length)) { // mehrere Dateien oder Ordner → Bibliothek
      if (window.native) await addImported(await window.native.libraryDropped(all));
      else { for (const f of pdfs) webFiles.set(f.name, f); await addImported({ files: pdfs.map((f) => ({ path: f.name, name: f.name, size: f.size, mtime: f.lastModified })) }); }
    } else if (pdfs.length) { const list = await Promise.all(pdfs.map(fromFile)); if (onSide) await append(list); else await openFiles(list); }
  } catch (err) { await fail(err); }
});
applyTheme(); showLibrary(true);
const ready = store.load().then((l) => { loaded = true; library.load(l); }, (e) => { loaded = true; return fail(e); });
if (window.native) {
  window.native.onOpenFile((f) => ready.then(() => openFiles([f])).catch(fail));
  window.native.onCloseRequest(async () => {
    if (document.querySelector('dialog[open]')) return; closeMenu();
    try { for (const d of [...docs]) if (!(await confirmDiscard(d))) return; await saved; window.native.confirmClose(); } catch (e) { await message('Speichern fehlgeschlagen', e.message); }
  });
  ready.then(() => window.native.initial()).then((f) => f && openFiles([f])).catch(fail);
} else addEventListener('beforeunload', (e) => { if (docs.some((d) => d.history.dirty)) e.preventDefault(); });
drawFavs(); setTool('pan'); refresh();
// Zugriff für automatisierte UI-Tests
window.__app = {
  viewer, tools, prefs, docs, library, images, ready, run, closeDoc, get history() { return history; }, get active() { return active; }, get showLib() { return showLib; }, get saved() { return saved; },
  openBytes: (bytes, name = 'Test.pdf', path) => openFiles([{ name, path: null, key: path, bytes }]), addImported, append: (b) => append([{ bytes: b }]), build: (o = {}) => buildPdf({ pages: history.state, sources: sourceBytes(), primary: active.primary, ...o }),
};
