import { displaySize } from '../core/geometry.js';
/** Vorschaubilder mit Mehrfachauswahl (Strg/Umschalt) und Drag-&-Drop-Sortierung. */
export class Sidebar {
  constructor(root, viewer, { onMove, onGoto, onSelect }) {
    Object.assign(this, { root, viewer, onMove, onGoto, onSelect }); this.selected = new Set(); this.anchor = null;
    this.io = new IntersectionObserver((es) => {
      for (const e of es) { const t = viewer.thumbs.get(e.target.dataset.id); if (t) t.visible = e.isIntersecting; }
      viewer.schedule();
    }, { root, rootMargin: '100px' });
    root.addEventListener('dragover', (e) => { if (!this.drag) return; e.preventDefault(); this.mark(this.target(e)); });
    root.addEventListener('drop', (e) => { if (!this.drag) return; e.preventDefault(); e.stopPropagation(); this.onMove(this.drag, this.target(e)); this.drag = null; this.mark(-1); });
    root.addEventListener('dragend', () => { this.drag = null; this.mark(-1); });
  }
  target(e) { const els = [...this.root.children], i = els.findIndex((el) => { const r = el.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; }); return i < 0 ? els.length : i; }
  mark(i) { [...this.root.children].forEach((el, k, all) => { el.classList.toggle('drop', k === i); el.classList.toggle('dropafter', i === all.length && k === i - 1); }); }
  sync(pages) {
    const ids = new Set(pages.map((p) => p.id));
    for (const [id, t] of this.viewer.thumbs) if (!ids.has(id)) { this.io.unobserve(t.root); t.root.remove(); if (t.thumb) this.viewer.cache.delete(t.thumb.key); this.viewer.thumbs.delete(id); }
    this.selected = new Set([...this.selected].filter((id) => ids.has(id)));
    pages.forEach((p, i) => {
      let t = this.viewer.thumbs.get(p.id);
      if (!t) {
        const root = document.createElement('div'); root.className = 'th'; root.dataset.id = p.id; root.draggable = true; root.innerHTML = '<div class="pic"></div><span></span>';
        t = { root, el: root.firstChild, visible: false, thumb: null }; this.viewer.thumbs.set(p.id, t);
        root.addEventListener('click', (e) => this.click(p.id, e));
        root.addEventListener('dragstart', (e) => { if (!this.selected.has(p.id)) this.select([p.id]); this.drag = [...this.selected]; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); });
        this.io.observe(root);
      }
      const d = displaySize(p); t.el.style.height = `${(132 * d.height) / d.width}px`;
      t.root.lastChild.textContent = i + 1;
      if (this.root.children[i] !== t.root) this.root.insertBefore(t.root, this.root.children[i] ?? null);
    });
    this.paint();
  }
  click(id, e) {
    const ids = this.viewer.pages.map((p) => p.id);
    if (e.ctrlKey || e.metaKey) { this.selected.has(id) ? this.selected.delete(id) : this.selected.add(id); this.anchor = id; this.paint(); this.onSelect(); return; }
    if (e.shiftKey && this.anchor) { const [a, b] = [ids.indexOf(this.anchor), ids.indexOf(id)].sort((x, y) => x - y); this.select(ids.slice(Math.max(0, a), b + 1)); return; }
    this.anchor = id; this.select([id]); this.onGoto(ids.indexOf(id));
  }
  select(ids) { this.selected = new Set(ids); this.paint(); this.onSelect(); }
  paint() { for (const [id, t] of this.viewer.thumbs) t.root.classList.toggle('sel', this.selected.has(id)); }
  current(i) {
    if (this.cur === this.viewer.pages[i]?.id) return;
    this.viewer.thumbs.get(this.cur)?.root.classList.remove('cur'); this.cur = this.viewer.pages[i]?.id;
    const t = this.viewer.thumbs.get(this.cur); t?.root.classList.add('cur'); t?.root.scrollIntoView({ block: 'nearest' });
  }
}
