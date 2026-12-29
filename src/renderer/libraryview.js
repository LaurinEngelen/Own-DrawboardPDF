import * as B from '../core/library.js';
import { dialog, esc, icon } from './ui.js';
import { menuBelow, openMenu } from './menu.js';

const PAGE = 300; // Zeilen je Schritt; hält auch große Bibliotheken leichtgewichtig
const COLS = [['name', 'Name'], ['group', 'Ordner'], ['path', 'Speicherort'], ['opened', 'Zuletzt geöffnet'], ['tags', 'Tags']];
const day = new Intl.DateTimeFormat('de', { day: '2-digit', month: '2-digit', year: 'numeric' }), clock = new Intl.DateTimeFormat('de', { hour: '2-digit', minute: '2-digit' });
export function when(t, now = new Date()) {
  if (!t) return '–'; const d = new Date(t), y = new Date(now); y.setDate(y.getDate() - 1);
  return d.toDateString() === now.toDateString() ? `Heute, ${clock.format(d)}` : d.toDateString() === y.toDateString() ? `Gestern, ${clock.format(d)}` : day.format(d);
}
const title = (i) => esc(i.name.replace(/\.pdf$/i, '')), count = (k) => `${k} ${k === 1 ? 'PDF' : 'PDFs'}`;
const tags = (i) => i.tags.map((t) => `<button class="tag" data-lib="tag" data-tag="${esc(t)}" title="Nach Tag filtern">${esc(t)}</button>`).join('');

/** Start- und Bibliotheksansicht. `host`: {open(items), openDialog(), newDoc(), import(kind), changed(library), isOpen(path), error(e)} */
export class LibraryView {
  constructor(root, host) {
    Object.assign(this, { root, host }); this.lib = B.emptyLibrary(); this.text = ''; this.folder = null; this.selected = new Set(); this.max = PAGE;
    root.innerHTML = `<div class="lib-head"><h1>Bibliothek</h1><label class="search">${icon('search')}<input id="lib-search" type="search" placeholder="Name, Ordner oder Tag suchen" aria-label="Bibliothek durchsuchen"></label>
      <div class="seg" role="group" aria-label="Ansicht"><button data-lib="view" data-view="folders" title="Nach Ordnern gruppiert">${icon('folders')}Ordner</button><button data-lib="view" data-view="list" title="Alle PDFs als Tabelle">${icon('list')}Liste</button></div>
      <span class="grow"></span><button class="line" data-lib="new">${icon('notebook')}Neues Notizbuch</button><button class="line" data-lib="open">${icon('open')}PDF öffnen</button><button class="pri" data-lib="add" aria-haspopup="menu">${icon('plus')}Hinzufügen${icon('down')}</button></div>
      <div class="lib-body" tabindex="-1"></div><div class="lib-sel" hidden></div>`;
    this.body = root.querySelector('.lib-body'); this.bar = root.querySelector('.lib-sel');
    root.querySelector('#lib-search').addEventListener('input', (e) => { this.text = e.target.value; this.max = PAGE; this.selected.clear(); this.render(); });
    root.addEventListener('click', (e) => this.click(e)); root.addEventListener('dblclick', (e) => { const i = this.itemAt(e); if (i && !e.target.closest('button,input')) host.open([i]); });
    root.addEventListener('keydown', (e) => { const el = e.target; if (e.key === 'Enter' && el.matches('tr[data-id]')) { const i = this.itemAt(e); if (i) host.open([i]); } });
    root.addEventListener('contextmenu', (e) => {
      const i = this.itemAt(e), f = e.target.closest('[data-folder]')?.dataset.folder; if (!i && !f) return; e.preventDefault();
      if (i) { if (!this.selected.has(i.id)) { this.selected = new Set([i.id]); this.paintSelection(); } openMenu(e.clientX, e.clientY, this.itemMenu(), { onError: host.error }); } else openMenu(e.clientX, e.clientY, this.folderMenu(f), { onError: host.error });
    });
  }
  load(lib) { this.lib = lib; this.render(); }
  /** Neue Bibliothek übernehmen, speichern und anzeigen. */
  update(lib) { this.lib = lib; const ids = new Set(lib.items.map((i) => i.id)); this.selected = new Set([...this.selected].filter((id) => ids.has(id))); this.host.changed(lib); this.render(); }
  itemAt(e) { const id = e.target.closest('[data-id]')?.dataset.id; return id && this.lib.items.find((i) => i.id === id); }
  picked() { return this.lib.items.filter((i) => this.selected.has(i.id)); }
  setSearch(t) { this.text = t; this.root.querySelector('#lib-search').value = t; }

  click(e) {
    const b = e.target.closest('[data-lib]'), h = this.host; if (!b) return; const d = b.dataset;
    const go = async (fn) => { try { await fn(); } catch (err) { h.error(err); } };
    const item = this.itemAt(e);
    switch (d.lib) {
      case 'open': go(() => h.openDialog()); break;
      case 'new': go(() => h.newDoc()); break;
      case 'add': menuBelow(b, this.addMenu(), { onError: h.error }); break;
      case 'import': go(() => h.import(d.kind)); break;
      case 'view': this.folder = null; this.max = PAGE; this.selected.clear(); this.update({ ...this.lib, view: d.view }); break;
      case 'sort': { const s = this.lib.sort; this.update({ ...this.lib, sort: { key: d.key, dir: s.key === d.key ? -s.dir : d.key === 'opened' ? -1 : 1 } }); break; }
      case 'folder': this.folder = b.dataset.folder; this.max = PAGE; this.selected.clear(); this.render(); this.body.scrollTop = 0; break;
      case 'back': this.folder = null; this.selected.clear(); this.render(); break;
      case 'folder-menu': menuBelow(b, this.folderMenu(b.closest('[data-folder]').dataset.folder), { onError: h.error }); break;
      case 'item': if (item) go(() => h.open([item])); break;
      case 'item-menu': if (item) { this.selected = new Set([item.id]); this.paintSelection(); menuBelow(b, this.itemMenu(), { onError: h.error }); } break;
      case 'check': if (item) { b.checked ? this.selected.add(item.id) : this.selected.delete(item.id); this.paintSelection(); } break;
      case 'all': for (const r of b.closest('table').querySelectorAll('tr[data-id]')) b.checked ? this.selected.add(r.dataset.id) : this.selected.delete(r.dataset.id); this.paintSelection(); break;
      case 'tag': this.setSearch(d.tag); this.folder = null; this.render(); break;
      case 'more': this.max += PAGE; this.render(); break;
      case 'sel-open': go(() => h.open(this.picked())); break;
      case 'sel-move': go(() => this.moveDialog()); break;
      case 'sel-tags': go(() => this.tagDialog()); break;
      case 'sel-remove': this.remove(); break;
      case 'sel-clear': this.selected.clear(); this.paintSelection(); break;
    }
  }
  addMenu() {
    return [{ label: 'PDF-Dateien …', icon: 'file', run: () => this.host.import('files') }, { label: 'Ganze Ordner (inkl. Unterordner) …', icon: 'folder', run: () => this.host.import('folders') }, '-', { label: 'Leeren Ordner anlegen …', icon: 'folderPlus', run: () => this.nameDialog('Ordner anlegen', '', (n) => B.addFolder(this.lib, n)) }];
  }
  itemMenu() {
    const n = this.selected.size; return [
      { label: n > 1 ? `${n} PDFs öffnen` : 'Öffnen', icon: 'open', run: () => this.host.open(this.picked()) }, '-',
      { label: 'In Ordner verschieben …', icon: 'folder', run: () => this.moveDialog() }, { label: 'Tags bearbeiten …', icon: 'tag', run: () => this.tagDialog() }, '-',
      { label: 'Aus Bibliothek entfernen', icon: 'trash', danger: true, run: () => this.remove() }];
  }
  folderMenu(name) {
    const items = this.lib.items.filter((i) => i.group === name);
    return [
      { label: 'Umbenennen …', icon: 'pencil', disabled: name === B.NO_GROUP && !items.length, run: () => this.nameDialog('Ordner umbenennen', name, (n) => { const l = B.renameFolder(this.lib, name, n); if (this.folder === name) this.folder = n.trim(); return l; }) }, '-',
      { label: 'Aus Bibliothek entfernen …', icon: 'trash', danger: true, run: async () => { if (items.length && !(await dialog('Ordner entfernen?', `<p>„${esc(name)}“ mit ${count(items.length)} aus der Bibliothek entfernen? Die Dateien selbst bleiben erhalten.</p>`, [['ok', 'Entfernen', true]]))) return; if (this.folder === name) this.folder = null; this.update(B.removeFolder(this.lib, name)); } }];
  }
  async nameDialog(head, value, fn) { const r = await dialog(head, `<label>Name<input name="n" value="${esc(value)}" maxlength="120"></label>`, [['ok', 'Übernehmen', true]], (d) => fn(d.n)); if (r) this.update(r.extra); }
  async moveDialog() {
    const ids = [...this.selected], names = B.groupItems(this.lib).map((g) => g.name).filter((n) => n !== B.NO_GROUP);
    const r = await dialog('In Ordner verschieben', `<p>Ändert nur die Zuordnung in der Bibliothek, nicht den Speicherort.</p><label>Ordner<input name="n" list="lib-names" placeholder="Vorhandener oder neuer Name"></label><datalist id="lib-names">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>`, [['ok', 'Verschieben', true]], (d) => B.moveToFolder(this.lib, ids, d.n));
    if (r) this.update(r.extra);
  }
  async tagDialog() {
    const items = this.picked(), ids = items.map((i) => i.id), common = items[0]?.tags.filter((t) => items.every((i) => i.tags.includes(t))) ?? [], known = B.allTags(this.lib);
    const r = await dialog('Tags bearbeiten', `<label>Tags<input name="t" value="${esc(common.join(', '))}" placeholder="z. B. Klausur, wichtig"></label><p class="hint">Mit Komma trennen.${known.length ? ` Bereits verwendet: ${esc(known.slice(0, 12).join(', '))}` : ''}</p>`, [['ok', 'Übernehmen', true]]);
    if (!r) return; const next = B.parseTags(r.form.t); let lib = this.lib;
    // Bei Mehrfachauswahl bleiben Tags erhalten, die nicht alle gemeinsam haben
    for (const i of items) lib = B.setTags(lib, [i.id], B.parseTags([...i.tags.filter((t) => !common.includes(t)), ...next].join(',')));
    this.update(lib); this.selected = new Set(ids); this.paintSelection();
  }
  remove() { const ids = [...this.selected]; this.selected.clear(); this.update(B.removeItems(this.lib, ids)); }

  // ---------- Darstellung ----------
  table(items, { group = true } = {}) {
    const s = this.lib.sort, list = B.sortItems(items, s), cols = COLS.filter(([k]) => group || k !== 'group');
    const row = (i) => `<tr data-id="${i.id}" tabindex="0"${this.selected.has(i.id) ? ' class="sel"' : ''}><td class="ck"><input type="checkbox" data-lib="check" aria-label="${title(i)} auswählen"${this.selected.has(i.id) ? ' checked' : ''}></td>${cols.map(([k]) => ({
      name: `<td class="nm"><button data-lib="item" title="${esc(i.name)}">${icon('file')}<span>${title(i)}</span>${this.host.isOpen(i.path) ? '<i class="dot" title="Geöffnet"></i>' : ''}</button></td>`,
      group: `<td title="${esc(i.group)}">${esc(i.group)}</td>`, path: `<td class="pt" title="${esc(i.path)}">${esc(B.dirOf(i.path) === i.path ? '–' : B.dirOf(i.path))}</td>`, opened: `<td class="dt">${when(i.opened)}</td>`, tags: `<td class="tg">${tags(i)}</td>`,
    })[k]).join('')}<td class="mr"><button data-lib="item-menu" title="Weitere Aktionen" aria-label="Weitere Aktionen">${icon('more')}</button></td></tr>`;
    const all = list.length && list.slice(0, this.max).every((i) => this.selected.has(i.id));
    return `<table><thead><tr><th class="ck"><input type="checkbox" data-lib="all" aria-label="Alle auswählen"${all ? ' checked' : ''}></th>${cols.map(([k, l]) => `<th class="c-${k}" aria-sort="${s.key === k ? (s.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-lib="sort" data-key="${k}">${l}${s.key === k ? `<span class="${s.dir > 0 ? 'up' : ''}">${icon('down')}</span>` : ''}</button></th>`).join('')}<th class="mr"></th></tr></thead><tbody>${list.slice(0, this.max).map(row).join('')}</tbody></table>${list.length > this.max ? `<button class="line more" data-lib="more">${list.length - this.max} weitere anzeigen</button>` : ''}`;
  }
  render() {
    const { lib, text } = this; if (this.folder !== null && !lib.folders.includes(this.folder) && !lib.items.some((i) => i.group === this.folder)) this.folder = null;
    for (const b of this.root.querySelectorAll('[data-lib=view]')) { const on = b.dataset.view === lib.view; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
    this.body.innerHTML = this.content(lib, text.trim()); this.paintSelection();
  }
  content(lib, text) {
    if (!lib.items.length && !lib.folders.length) return `<div class="empty">${icon('library')}<h2>Noch keine PDFs in der Bibliothek</h2><p>Füge einzelne PDFs oder ganze Kursordner hinzu. Ordnernamen werden als Kurs übernommen.<br>Du kannst Dateien und Ordner auch hierher ziehen.</p><div><button class="pri" data-lib="import" data-kind="folders">${icon('folder')}Ordner hinzufügen</button><button class="line" data-lib="import" data-kind="files">${icon('file')}PDFs hinzufügen</button></div></div>`;
    const none = `<div class="empty small"><p>Keine Treffer für „${esc(text)}“.</p></div>`;
    const groups = B.groupItems(lib, text);
    const groupSection = (g) => `<section class="lib-group" data-folder="${esc(g.name)}"><h2>${icon('folder')}${esc(g.name)}<span class="mut">${count(g.items.length)}</span></h2><div class="lib-group-body">${this.table(g.items, { group: false })}</div></section>`;
    if (lib.view === 'list') { const filled = groups.filter((g) => g.items.length); return filled.length ? filled.map(groupSection).join('') : text ? none : '<div class="empty small"><p>Noch keine PDFs.</p></div>'; }
    if (this.folder !== null) {
      const items = B.search(lib.items.filter((i) => i.group === this.folder), text);
      return `<div class="crumb" data-folder="${esc(this.folder)}"><button data-lib="back">Alle Ordner</button>${icon('right')}<h2>${esc(this.folder)}</h2><span class="mut">${count(items.length)}</span><button data-lib="folder-menu" title="Ordneraktionen" aria-label="Ordneraktionen">${icon('more')}</button></div>${items.length ? this.table(items, { group: false }) : text ? none : '<div class="empty small"><p>Dieser Ordner ist leer. Verschiebe PDFs über „In Ordner verschieben“ hierher.</p></div>'}`;
    }
    if (text) return groups.length ? groups.map(groupSection).join('') : none;
    const recent = B.recentItems(lib);
    return `${recent.length ? `<section><h2>${icon('clock')}Zuletzt geöffnet</h2><div class="recent">${recent.map((i) => `<button class="card" data-lib="item" data-id="${i.id}" title="${esc(i.path)}">${icon('file')}<span><b>${title(i)}</b><small>${esc(i.group)} · ${when(i.opened)}</small></span></button>`).join('')}</div></section>` : ''}
      <section><h2>${icon('folder')}Ordner</h2><div class="folders">${groups.map((g) => `<div class="fold" data-folder="${esc(g.name)}"><button class="card" data-lib="folder" data-folder="${esc(g.name)}">${icon('folder')}<span><b>${esc(g.name)}</b><small>${count(g.items.length)}</small><small class="pre">${g.items.slice(0, 3).map(title).join(' · ')}</small></span></button><button data-lib="folder-menu" title="Ordneraktionen" aria-label="Ordneraktionen für ${esc(g.name)}">${icon('more')}</button></div>`).join('')}</div></section>`;
  }
  paintSelection() {
    for (const r of this.body.querySelectorAll('tr[data-id]')) { const on = this.selected.has(r.dataset.id); r.classList.toggle('sel', on); r.querySelector('[data-lib=check]').checked = on; }
    const n = this.selected.size; this.bar.hidden = !n;
    if (n) this.bar.innerHTML = `<b>${n} ausgewählt</b><button data-lib="sel-open">${icon('open')}Öffnen</button><button data-lib="sel-move">${icon('folder')}Verschieben</button><button data-lib="sel-tags">${icon('tag')}Tags</button><button class="danger" data-lib="sel-remove">${icon('trash')}Entfernen</button><button data-lib="sel-clear" title="Auswahl aufheben" aria-label="Auswahl aufheben">${icon('close')}</button>`;
  }
}
