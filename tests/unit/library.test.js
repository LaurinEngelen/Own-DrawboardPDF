import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as B from '../../src/core/library.js';
import { scanFolder, scanPaths } from '../../electron/scan.js';

const file = (path, chain) => ({ path, name: path.split(/[\\/]/).pop(), size: 10, mtime: 5, chain });
const groups = (lib) => Object.fromEntries(B.groupItems(lib).map((g) => [g.name, g.items.map((i) => i.name)]));
async function tree(t, files) {
  const root = await mkdtemp(join(tmpdir(), 'lib-')); t.after(() => rm(root, { recursive: true, force: true }));
  for (const f of files) { await mkdir(join(root, f, '..'), { recursive: true }); await writeFile(join(root, f), 'x'); }
  return root;
}

test('Ordnernamen werden zum Kurs; reine Materialordner und Semester nicht', () => {
  for (const [chain, want] of [
    [['Robotik'], 'Robotik'], [['Studium', 'Robotik'], 'Robotik'], [['Studium', 'Robotik', 'Übungen'], 'Robotik'], [['Computergrafik', 'Vorlesung'], 'Computergrafik'],
    [['Computergrafik', 'Kapitel 3'], 'Computergrafik'], [['Studium', '3. Semester', 'Verteilte Systeme', 'Folien'], 'Verteilte Systeme'], [['Studium', 'WS 24'], 'WS 24'], [['Studium', 'Semesterarbeit'], 'Semesterarbeit'],
    [['Kurs', 'U\u0308bungen'], 'Kurs'], [[], B.NO_GROUP],
  ]) assert.equal(B.groupFor(chain), want, chain.join('/'));
  assert.equal(B.groupFromPath('C:\\Uni\\Robotik\\Folien\\a.pdf'), 'Robotik'); assert.equal(B.groupFromPath('a.pdf'), B.NO_GROUP); assert.equal(B.groupFromPath('C:\\a.pdf'), B.NO_GROUP);
});
test('Mehrere Ordner inkl. Unterordner und einzelne PDFs gemeinsam importieren', async (t) => {
  const root = await tree(t, ['Studium/Computergrafik/VL 1.pdf', 'Studium/Computergrafik/Übungen/Blatt 1.PDF', 'Studium/Robotik/Folien/tief/K.pdf', 'Studium/Robotik/notiz.txt', 'Studium/.versteckt/x.pdf', 'Verteilte Systeme/Uhren.pdf', 'Extra/Einzeln.pdf']);
  const r = await scanPaths([join(root, 'Studium'), join(root, 'Verteilte Systeme'), join(root, 'Extra/Einzeln.pdf'), join(root, 'fehlt')]);
  assert.deepEqual(r.failed, ['fehlt']); assert.equal(r.truncated, false); assert.ok(r.files.every((f) => f.size === 1 && f.mtime > 0));
  const { library, added } = B.addFiles(B.emptyLibrary(), r.files); assert.equal(added, 5);
  assert.deepEqual(groups(library), { Computergrafik: ['Blatt 1.PDF', 'VL 1.pdf'], Extra: ['Einzeln.pdf'], Robotik: ['K.pdf'], 'Verteilte Systeme': ['Uhren.pdf'] });
});
test('Direkt gewählter Materialordner übernimmt den Kurs darüber', async (t) => {
  const root = await tree(t, ['Robotik/Folien/K.pdf']), r = await scanFolder(join(root, 'Robotik/Folien'));
  assert.deepEqual(groups(B.addFiles(B.emptyLibrary(), r.files).library), { Robotik: ['K.pdf'] });
});
test('Ordnersuche: Obergrenze, keine Endlosschleife über Verknüpfungen', async (t) => {
  const root = await tree(t, ['a/1.pdf', 'a/2.pdf', 'b/3.pdf']); await symlink(root, join(root, 'a/kreis')).catch(() => {});
  assert.equal((await scanFolder(root)).files.length, 3); const r = await scanFolder(root, { max: 2 }); assert.equal(r.files.length, 2); assert.ok(r.truncated);
  await assert.rejects(scanFolder(join(root, 'gibtsnicht')));
});
test('Erneuter Import: keine Dopplung (Windows ohne Groß/Klein), Ordner, Tags und Verlauf bleiben', () => {
  let lib = B.addFiles(B.emptyLibrary(), [file('C:\\Uni\\A\\x.pdf', ['A'])], 100).library; const id = lib.items[0].id;
  lib = B.setTags(B.moveToFolder(lib, [id], 'Eigener'), [id], ['Klausur']); lib = B.markOpened(lib, file('C:\\Uni\\A\\x.pdf'), 200);
  const r = B.addFiles(lib, [{ ...file('c:/uni/a/X.pdf', ['A']), size: 99 }], 300);
  assert.equal(r.added, 0); assert.equal(r.skipped, 1); const [i] = r.library.items; assert.equal(r.library.items.length, 1);
  assert.deepEqual([i.group, i.tags, i.opened, i.added, i.size], ['Eigener', ['Klausur'], 200, 100, 99]);
  assert.equal(B.addFiles(B.emptyLibrary(), [file('/a/x.pdf'), file('/a/X.pdf')]).added, 2, 'Linux unterscheidet');
});
test('Zuletzt geöffnet, Suche über Name/Ordner/Tags, Sortierung', () => {
  let lib = B.addFiles(B.emptyLibrary(), [file('/s/R/Blatt 10.pdf', ['R']), file('/s/R/Blatt 2.pdf', ['R']), file('/s/G/Ähnlichkeit.pdf', ['G'])], 1).library;
  lib = B.markOpened(B.markOpened(lib, file('/s/G/Ähnlichkeit.pdf'), 10), file('/s/R/Blatt 2.pdf'), 20); lib = B.markOpened(lib, file('/neu/N.pdf'), 5);
  const names = (l) => l.map((i) => i.name.replace('.pdf', ''));
  assert.deepEqual(names(B.recentItems(lib)), ['Blatt 2', 'Ähnlichkeit', 'N']); assert.deepEqual(names(B.recentItems(lib, 1)), ['Blatt 2']);
  assert.deepEqual(names(B.sortItems(lib.items, { key: 'name', dir: 1 })), ['Ähnlichkeit', 'Blatt 2', 'Blatt 10', 'N']); assert.deepEqual(names(B.sortItems(lib.items, { key: 'opened', dir: -1 })).slice(0, 2), ['Blatt 2', 'Ähnlichkeit']);
  lib = B.setTags(lib, [lib.items[0].id], B.parseTags('#Klausur, klausur; C#')); assert.deepEqual(lib.items[0].tags, ['Klausur', 'C#']);
  assert.deepEqual(names(B.search(lib.items, 'blatt klausur')), ['Blatt 10']); assert.deepEqual(names(B.search(lib.items, 'a\u0308hn')), ['Ähnlichkeit']); assert.equal(B.search(lib.items, 'xyz').length, 0);
});
test('Eigene Ordner: anlegen, umbenennen, entfernen', () => {
  let lib = B.addFolder(B.addFiles(B.emptyLibrary(), [file('/s/A/1.pdf', ['A']), file('/s/B/2.pdf', ['B'])]).library, ' Leer '); assert.deepEqual(Object.keys(groups(lib)), ['A', 'B', 'Leer']);
  lib = B.renameFolder(lib, 'A', 'B'); assert.deepEqual(groups(lib).B, ['1.pdf', '2.pdf']); assert.throws(() => B.addFolder(lib, '  ')); lib = B.removeFolder(lib, 'B'); assert.equal(lib.items.length, 0); assert.deepEqual(lib.folders, ['Leer']);
});
test('Gespeicherte Bibliothek: Rundreise, defekte Daten werden aussortiert', () => {
  const lib = B.markOpened(B.addFiles({ ...B.emptyLibrary(), view: 'list' }, [file('/s/A/1.pdf', ['A'])]).library, file('/s/A/1.pdf'), 7), strip = ({ items, ...l }) => ({ ...l, items: items.map(({ id, ...i }) => i) });
  assert.deepEqual(strip(B.sanitizeLibrary(JSON.parse(JSON.stringify(lib)))), strip(lib));
  for (const bad of [null, 5, 'x', [], { items: 'x' }]) assert.deepEqual(B.sanitizeLibrary(bad), B.emptyLibrary());
  const s = B.sanitizeLibrary({ sort: { key: 'constructor' }, folders: [1, 'F', 'F'], items: [{ path: 3 }, null, { path: '/a.pdf', tags: [1, 'x'], opened: 'nein' }, { path: '/a.pdf' }] });
  assert.equal(s.items.length, 1); assert.deepEqual([s.items[0].name, s.items[0].tags, s.items[0].opened, s.folders, s.sort.key], ['a.pdf', ['x'], 0, ['F'], 'opened']);
});
