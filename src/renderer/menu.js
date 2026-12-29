import { esc, icon } from './ui.js';

let root = null, restore = null;
export const menuOpen = () => !!root;
export function closeMenu() {
  if (!root) return; root.remove(); root = null;
  removeEventListener('pointerdown', outside, true); removeEventListener('blur', closeMenu); removeEventListener('resize', closeMenu);
  if (restore?.isConnected && document.activeElement === document.body) restore.focus({ preventScroll: true }); restore = null;
}
const outside = (e) => { if (!e.target.closest?.('.menu')) closeMenu(); };

/**
 * Popup-Menü an Bildschirmposition. items: '-' | {label, icon?, key?, disabled?, danger?, checked?, run?, sub?:items, aside?:{icon,title,run}}
 * Bedienbar per Maus und Tastatur (Pfeile, Enter, Escape).
 */
export function openMenu(x, y, items, { onError = console.error } = {}) {
  closeMenu(); restore = document.activeElement;
  root = document.createElement('div'); root.className = 'menus'; document.body.append(root);
  const build = (list, px, py, parent) => {
    const el = document.createElement('div'); el.className = 'menu'; el.setAttribute('role', 'menu'); el.tabIndex = -1; el.parentButton = parent;
    let open = null; const closeSub = () => { open?.remove(); open = null; for (const b of el.querySelectorAll('[aria-expanded=true]')) b.setAttribute('aria-expanded', 'false'); };
    const fire = async (fn) => { closeMenu(); try { await fn(); } catch (e) { onError(e); } };
    for (const it of list) {
      if (it === '-') { if (el.lastChild && el.lastChild.tagName !== 'HR') el.append(document.createElement('hr')); continue; }
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.disabled = !!it.disabled; b.className = it.danger ? 'danger' : '';
      b.innerHTML = `<span class="ic">${it.icon ? icon(it.icon) : ''}</span><span class="lb">${esc(it.label)}</span>${it.key ? `<kbd aria-hidden="true">${esc(it.key)}</kbd>` : ''}${it.sub ? icon('right') : it.checked ? icon('check') : ''}`;
      const expand = (focus) => { closeSub(); const r = b.getBoundingClientRect(); open = build(it.sub, [r.right - 4, r.left + 4], r.top - 5, b); b.setAttribute('aria-expanded', 'true'); if (focus) open.querySelector('button:enabled')?.focus(); };
      if (it.sub) b.setAttribute('aria-expanded', 'false');
      b.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; if (it.sub) { if (b.getAttribute('aria-expanded') !== 'true') expand(false); } else closeSub(); b.focus({ preventScroll: true }); });
      b.addEventListener('click', () => (it.sub ? expand(false) : fire(it.run))); b.expand = it.sub ? expand : null;
      if (it.aside) {
        const row = document.createElement('div'), a = document.createElement('button'); row.className = 'row'; a.type = 'button'; a.innerHTML = icon(it.aside.icon); a.title = it.aside.title; a.setAttribute('aria-label', it.aside.title);
        a.addEventListener('click', () => fire(it.aside.run)); row.append(b, a); el.append(row);
      } else el.append(b);
    }
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('keydown', (e) => {
      e.stopPropagation(); const bs = [...el.querySelectorAll('button:enabled')], i = bs.indexOf(document.activeElement), k = e.key;
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Home' || k === 'End') { const d = k === 'ArrowDown' ? i + 1 : k === 'ArrowUp' ? (i < 0 ? -1 : i - 1) : k === 'Home' ? 0 : -1; bs.at(d % bs.length)?.focus(); }
      else if (k === 'ArrowRight') document.activeElement.expand?.(true);
      else if (k === 'ArrowLeft' && parent) { parent.focus(); parent.setAttribute('aria-expanded', 'false'); el.remove(); }
      else if (k === 'Enter' && document.activeElement.expand) document.activeElement.expand(true);
      else if (k === 'Escape' || k === 'Tab') closeMenu(); else return;
      e.preventDefault();
    });
    root.append(el);
    const w = el.offsetWidth, h = el.offsetHeight, [left, alt] = Array.isArray(px) ? px : [px, px];
    el.style.left = `${Math.max(4, left + w > innerWidth - 4 ? (Array.isArray(px) ? alt - w : innerWidth - w - 4) : left)}px`; el.style.top = `${Math.max(4, Math.min(innerHeight - h - 4, py))}px`;
    return el;
  };
  build(items, x, y, null).focus({ preventScroll: true });
  addEventListener('pointerdown', outside, true); addEventListener('blur', closeMenu); addEventListener('resize', closeMenu);
}
/** Menü unter einer Schaltfläche. */
export function menuBelow(button, items, opts) { const r = button.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, items, opts); }
