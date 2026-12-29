/**
 * Bibliothek (reine Logik, von Renderer und Hauptprozess genutzt).
 *  library = {version, view:'folders'|'list', sort:{key,dir}, folders:[eigene, evtl. leere Ordner], items:[…]}
 *  item    = {id, path, name, group, sub, tags:[…], added, opened, size, mtime}
 * Alle Operationen liefern neue Objekte. Aus der Bibliothek entfernen löscht nie eine Datei.
 */
export const NO_GROUP = 'Ohne Ordner';
export const SORT_KEYS = ['name', 'group', 'path', 'opened', 'tags'];
export const emptyLibrary = () => ({ version: 1, view: 'folders', sort: { key: 'opened', dir: -1 }, folders: [], items: [] });

/** Vergleichsschlüssel eines Pfades; Windows-Pfade (Laufwerk/UNC) sind unabhängig von Groß-/Kleinschreibung. */
export function pathKey(path) {
  const p = String(path).replace(/\\/g, '/');
  return /^([a-z]:|\/\/)/i.test(p) ? p.toLowerCase() : p;
}
export const dirOf = (path) => String(path).replace(/[\\/][^\\/]*$/, '');

// Ordner, die nur Material sortieren („Übungen“, „Kapitel 3“), sind kein eigener Kurs – der Elternordner ist es.
const GENERIC = /^(\d+|vorlesung(en|sfolien)?|vl|lectures?|(ü|ue)bung(en|sbl(ä|ae)tter)?|(ü|ue)b?|exercises?|folien|slides?|skripte?|script|bl(ä|ae)tt(er)?|blatt|tutori(um|en|als?)|klausur(en)?|altklausur(en)?|exams?|material(ien)?|l(ö|oe)sung(en)?|solutions?|praktikum|labor|literatur|papers?|notizen|notes|pdfs?|(kapitel|woche|week|teil|chapter|(ü|ue)bung|blatt|vorlesung|vl)[ _-]*\d+)$/i;
// Semesterordner sind nur Behälter für Kurse.
const SEMESTER = /semester\b|^(ws|ss|wise|sose|wintersem|sommersem)[ _-]*\d/i;

/** Kursname aus der Ordnerkette [gewählter Ordner, Unterordner, …] einer Datei. */
export function groupFor(chain) {
  const [root, ...dirs] = chain.map((d) => d.normalize('NFC').trim()).filter(Boolean);
  if (!root) return NO_GROUP;
  if (!dirs.length) return root;
  const at = dirs.findIndex((d) => !SEMESTER.test(d));
  if (at < 0) return dirs[dirs.length - 1]; // nur Semesterordner
  return GENERIC.test(dirs[at]) ? (at ? dirs[at - 1] : root) : dirs[at];
}
/** Kursname einer einzeln gewählten Datei: nächster Ordner, der nicht nur Material sortiert. */
export function groupFromPath(path) {
  const dirs = dirOf(path).split(/[\\/]/).filter((d) => d && !/^[a-z]:$/i.test(d));
  if (!/[\\/]/.test(path) || !dirs.length) return NO_GROUP;
  return dirs.findLast((d) => !GENERIC.test(d.normalize('NFC'))) ?? dirs[dirs.length - 1];
}

const str = (v, max = 400) => (typeof v === 'string' ? v.slice(0, max) : '');
const time = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
export const parseTags = (text) => { const seen = new Set(); return String(text).split(/[,;]/).map((t) => t.trim().replace(/^#+/, '').slice(0, 40)).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())); };
let n = 0;
const newId = () => `l${Date.now().toString(36)}${(n++).toString(36)}`;

/** Prüft gespeicherte Daten; Unbrauchbares fällt weg, der Rest bleibt erhalten. */
export function sanitizeLibrary(raw) {
  const lib = emptyLibrary(); if (!raw || typeof raw !== 'object') return lib;
  if (raw.view === 'list') lib.view = 'list';
  if (SORT_KEYS.includes(raw.sort?.key)) lib.sort = { key: raw.sort.key, dir: raw.sort.dir === 1 ? 1 : -1 };
  if (Array.isArray(raw.folders)) lib.folders = [...new Set(raw.folders.map((f) => str(f, 120).trim()).filter(Boolean))];
  const seen = new Set();
  for (const i of Array.isArray(raw.items) ? raw.items : []) {
    if (!i || typeof i.path !== 'string' || !i.path || seen.has(pathKey(i.path))) continue;
    seen.add(pathKey(i.path));
    lib.items.push({
      id: newId(), path: i.path, name: str(i.name) || i.path.split(/[\\/]/).pop(), group: str(i.group, 120).trim() || NO_GROUP, sub: str(i.sub),
      tags: Array.isArray(i.tags) ? parseTags(i.tags.filter((t) => typeof t === 'string').join(',')) : [], added: time(i.added), opened: time(i.opened), size: time(i.size), mtime: time(i.mtime),
    });
  }
  return lib;
}

/**
 * Nimmt Dateien auf. files: [{path, name, size?, mtime?, chain?:[gewählter Ordner, Unterordner…]}]
 * Bereits bekannte Pfade behalten Ordner, Tags und Verlauf – ein erneuter Import macht nichts kaputt.
 */
export function addFiles(lib, files, now = Date.now()) {
  const known = new Map(lib.items.map((i, k) => [pathKey(i.path), k])), items = [...lib.items]; let added = 0, skipped = 0;
  for (const f of files) {
    const key = pathKey(f.path), at = known.get(key);
    if (at !== undefined) { skipped++; items[at] = { ...items[at], size: f.size || items[at].size, mtime: f.mtime || items[at].mtime }; continue; }
    known.set(key, items.length); added++;
    items.push({ id: newId(), path: f.path, name: f.name, group: groupOf(f), sub: f.chain?.slice(1).join(' / ') ?? '', tags: [], added: now, opened: 0, size: f.size || 0, mtime: f.mtime || 0 });
  }
  return { library: { ...lib, items }, added, skipped };
}
function groupOf(f) {
  if (!f.chain?.length) return groupFromPath(f.path);
  const g = groupFor(f.chain); // direkt „…/Computergrafik/Übungen“ gewählt → Computergrafik
  return g === f.chain[0] && GENERIC.test(g) && /^([\\/]|[a-z]:)/i.test(f.path) ? groupFromPath(f.path) : g;
}
export function markOpened(lib, file, now = Date.now()) {
  const { library } = addFiles(lib, [file], now), key = pathKey(file.path);
  return { ...library, items: library.items.map((i) => (pathKey(i.path) === key ? { ...i, opened: now } : i)) };
}
const patch = (lib, ids, fn) => { const set = new Set(ids); return { ...lib, items: lib.items.map((i) => (set.has(i.id) ? { ...i, ...fn(i) } : i)) }; };
export const removeItems = (lib, ids) => { const set = new Set(ids); return { ...lib, items: lib.items.filter((i) => !set.has(i.id)) }; };
export const setTags = (lib, ids, tags) => patch(lib, ids, () => ({ tags: [...tags] }));
export function addFolder(lib, name) {
  name = name.trim(); if (!name) throw new Error('Bitte einen Namen eingeben.');
  return lib.folders.includes(name) || lib.items.some((i) => i.group === name) ? lib : { ...lib, folders: [...lib.folders, name] };
}
export const moveToFolder = (lib, ids, name) => { const l = addFolder(lib, name); return patch(l, ids, () => ({ group: name.trim() })); };
export function renameFolder(lib, from, to) {
  to = to.trim(); if (!to) throw new Error('Bitte einen Namen eingeben.');
  return { ...lib, folders: [...new Set(lib.folders.map((f) => (f === from ? to : f)))], items: lib.items.map((i) => (i.group === from ? { ...i, group: to } : i)) };
}
/** Entfernt einen Ordner samt Einträgen aus der Bibliothek (Dateien bleiben unberührt). */
export const removeFolder = (lib, name) => ({ ...lib, folders: lib.folders.filter((f) => f !== name), items: lib.items.filter((i) => i.group !== name) });

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
/** Alle Suchwörter müssen in Name, Ordner, Pfad oder Tags vorkommen. */
export function search(items, text) {
  const words = text.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean); if (!words.length) return items;
  return items.filter((i) => { const hay = `${i.name}\n${i.group}\n${i.path}\n${i.tags.map((t) => `#${t}`).join(' ')}`.normalize('NFC').toLowerCase(); return words.every((w) => hay.includes(w)); });
}
export function sortItems(items, { key, dir }) {
  const val = { name: (i) => i.name, group: (i) => i.group, path: (i) => i.path, tags: (i) => i.tags.join(', ') }[key];
  return [...items].sort((a, b) => (key === 'opened' ? a.opened - b.opened : collator.compare(val(a), val(b))) * dir || collator.compare(a.name, b.name));
}
/** Ordneransicht: [{name, items}] alphabetisch, „Ohne Ordner“ zuletzt; leere eigene Ordner nur ohne Suche. */
export function groupItems(lib, text = '') {
  const map = new Map(text.trim() ? [] : lib.folders.map((f) => [f, []]));
  for (const i of search(lib.items, text)) { if (!map.has(i.group)) map.set(i.group, []); map.get(i.group).push(i); }
  return [...map].map(([name, items]) => ({ name, items: sortItems(items, { key: 'name', dir: 1 }) }))
    .sort((a, b) => (a.name === NO_GROUP) - (b.name === NO_GROUP) || collator.compare(a.name, b.name));
}
export const recentItems = (lib, max = 6) => lib.items.filter((i) => i.opened).sort((a, b) => b.opened - a.opened).slice(0, max);
export const allTags = (lib) => [...new Set(lib.items.flatMap((i) => i.tags))].sort(collator.compare);
