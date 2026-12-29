import { apply, normRot, scaleOf } from '../core/geometry.js';
import { applyTextStyle, createAnnotation, textPad } from '../core/annotations.js';
import { darkColor, hexToRgb } from '../core/color.js';
import { fontOf, measureText } from './paint.js';
import { icon } from './ui.js';

const TEXT = ['#000000', '#e02020', '#1a5fd0', '#1e9a48', '#f08a00'], BACK = ['#ffffff', '#fff3a3', '#cfe8ff', '#d5f5d9'];
const sw = (kind, c) => `<button type="button" class="sw" data-tx="${kind}" data-value="${c}" style="background:${c}" aria-label="${kind === 'color' ? 'Textfarbe' : 'Hintergrund'} ${c}"></button>`;
const tool = (name, ic, title) => `<button type="button" data-tx="${name}" title="${title}" aria-label="${title}">${icon(ic)}</button>`;

/**
 * Texteingabe direkt auf der Seite mit schwebendem Eigenschaften-Menü. Jede Änderung wirkt sofort auf das Textfeld.
 * Ergebnis über onDone: Annotation, null (löschen/leer) oder undefined (verworfen/unverändert).
 */
export function openTextEditor({ host, viewer, page, at, existing, style, onStyle, onDone }) {
  let ann = existing ?? applyTextStyle(createAnnotation({ type: 'text', width: 1, points: [at], angle: (-normRot(page.rotation) * Math.PI) / 180 }), style);
  const el = document.createElement('textarea'), bar = document.createElement('div'); let done = false;
  el.className = 'edit'; el.value = existing?.text ?? ''; el.spellcheck = false; el.setAttribute('aria-label', 'Textfeld');
  bar.id = 'textbar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Texteigenschaften');
  bar.innerHTML = `<div>${tool('smaller', 'smaller', 'Schrift kleiner')}<input type="number" data-tx="size" min="4" max="200" step="1" aria-label="Schriftgröße" title="Schriftgröße (pt)">${tool('bigger', 'bigger', 'Schrift größer')}<span class="sep"></span>${tool('bold', 'bold', 'Fett (Strg+B)')}${tool('italic', 'italic', 'Kursiv (Strg+I)')}<span class="grow"></span>${tool('delete', 'trash', 'Textfeld löschen')}${tool('done', 'check', 'Fertig (Strg+Enter)')}</div>
    <div><span class="cap">Text</span>${TEXT.map((c) => sw('color', c)).join('')}<input type="color" data-tx="color" aria-label="Eigene Textfarbe" title="Eigene Textfarbe"></div>
    <div><span class="cap">Hintergrund</span><button type="button" class="sw none" data-tx="bg" data-value="" title="Kein Hintergrund" aria-label="Kein Hintergrund"></button>${BACK.map((c) => sw('bg', c)).join('')}<input type="color" data-tx="bg" aria-label="Eigene Hintergrundfarbe" title="Eigene Hintergrundfarbe"><input type="range" data-tx="bgOpacity" min="5" max="100" step="5" aria-label="Deckkraft des Hintergrunds" title="Deckkraft des Hintergrunds"></div>`;
  const q = (s) => bar.querySelector(s), tint = (c) => (viewer.dark ? darkColor(c) : c);

  /** Position, Größe und Aussehen aus ann ableiten – auch nach Scrollen oder Zoomen. */
  const place = () => {
    const m = viewer.matrix(page), z = scaleOf(m), [x, y] = apply(m, ...ann.points[0]), pad = textPad(ann) * z, b = measureText(el.value || 'Text', ann);
    Object.assign(el.style, {
      left: `${x}px`, top: `${y}px`, font: fontOf(ann, ann.size * z, '/1.25'), color: tint(ann.color), padding: `${pad}px`,
      background: ann.bg ? `rgb(${hexToRgb(tint(ann.bg)).join(' ')} / ${ann.bgOpacity ?? 1})` : 'transparent',
      width: `${b.boxW * z + ann.size * z * 0.4 + 2 * pad}px`, height: `${b.boxH * z + 2 * pad + 2}px`,
      transform: `rotate(${(ann.angle || 0) + (normRot(page.rotation) * Math.PI) / 180}rad) translate(${-pad}px,${-pad}px)`,
    });
    const h = host.getBoundingClientRect(), r = el.getBoundingClientRect(), w = bar.offsetWidth, t = bar.offsetHeight, W = host.clientWidth, H = host.clientHeight;
    const box = { l: r.left - h.left, r: r.right - h.left, t: r.top - h.top, b: r.bottom - h.top }, clamp = (v, max) => Math.max(6, Math.min(max, v));
    let left = clamp(box.l, W - w - 6), top;
    if (box.t - t - 10 >= 6) top = box.t - t - 10; else if (box.b + t + 10 <= H - 6) top = box.b + 10;
    else { top = clamp(box.t, H - t - 6); left = box.r + 10 + w <= W - 6 ? box.r + 10 : clamp(box.l - w - 10, W - w - 6); }
    bar.style.left = `${left}px`; bar.style.top = `${top}px`;
  };
  const show = () => {
    if (document.activeElement !== q('[data-tx=size]')) q('[data-tx=size]').value = ann.size;
    q('[data-tx=bold]').classList.toggle('on', !!ann.bold); q('[data-tx=italic]').classList.toggle('on', !!ann.italic);
    q('input[data-tx=color]').value = ann.color; q('input[data-tx=bg]').value = ann.bg ?? '#ffffff';
    const o = q('[data-tx=bgOpacity]'); o.disabled = !ann.bg; o.value = (ann.bgOpacity ?? 1) * 100;
    for (const b of bar.querySelectorAll('.sw')) b.classList.toggle('on', b.dataset.value === ((b.dataset.tx === 'color' ? ann.color : ann.bg) ?? ''));
    place();
  };
  const set = (patch) => { ann = applyTextStyle(ann, patch); if (!existing) onStyle?.(applyTextStyle({}, ann)); show(); };
  const finish = (result) => {
    if (done) return; done = true; const text = el.value.replace(/\s+$/, ''); el.remove(); bar.remove();
    if (result === 'cancel') onDone(undefined); else if (result === 'delete' || !text) onDone(null);
    else { const a = { ...ann, text, ...measureText(text, ann) }; onDone(existing && JSON.stringify(a) === JSON.stringify(existing) ? undefined : a); }
  };
  const ACT = {
    smaller: () => set({ size: ann.size - (ann.size > 24 ? 2 : 1) }), bigger: () => set({ size: ann.size + (ann.size >= 24 ? 2 : 1) }),
    bold: () => set({ bold: !ann.bold }), italic: () => set({ italic: !ann.italic }), delete: () => finish('delete'), done: () => finish('keep'),
  };
  // Schaltflächen nehmen dem Textfeld den Fokus nicht weg – man tippt einfach weiter
  bar.addEventListener('pointerdown', (e) => { e.stopPropagation(); if (!e.target.closest('input')) e.preventDefault(); });
  bar.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.value !== undefined) set({ [b.dataset.tx]: b.dataset.value || null }); else ACT[b.dataset.tx](); });
  bar.addEventListener('input', (e) => {
    const { tx } = e.target.dataset, v = e.target.value;
    if (tx === 'bgOpacity') set({ bgOpacity: v / 100 }); else if (tx !== 'size') set({ [tx]: v }); else if (+v >= 4 && +v <= 200) set({ size: +v });
  });
  bar.addEventListener('change', (e) => { if (e.target.dataset.tx === 'size') { if (+e.target.value > 0) set({ size: +e.target.value }); e.target.value = ann.size; } });
  const keys = (e) => {
    e.stopPropagation(); const mod = (e.ctrlKey || e.metaKey) && !e.altKey, k = e.key.toLowerCase();
    if (e.key === 'Escape') { e.preventDefault(); finish('cancel'); } else if (e.key === 'Enter' && mod) finish('keep');
    else if (e.key === 'Enter' && e.target !== el && e.target.matches('input')) { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); el.focus(); }
    else if (mod && (k === 'b' || k === 'i')) { e.preventDefault(); ACT[k === 'b' ? 'bold' : 'italic'](); }
  };
  const blur = (e) => {
    if (done || e.relatedTarget === el || bar.contains(e.relatedTarget)) return;
    // Farbwähler und Fensterwechsel nehmen nur vorübergehend den Fokus
    setTimeout(() => { const a = document.activeElement; if (!done && document.hasFocus() && a !== el && !bar.contains(a)) finish('keep'); });
  };
  for (const n of [el, bar]) { n.addEventListener('keydown', keys); n.addEventListener('focusout', blur); }
  el.addEventListener('input', place);
  host.append(el, bar); show(); el.focus({ preventScroll: true }); if (existing) el.setSelectionRange(el.value.length, el.value.length);
  return { finish: () => finish('keep'), place };
}
