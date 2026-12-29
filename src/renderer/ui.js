export { icon } from './icons.js';
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Modaler Dialog. buttons: [[wert, beschriftung, primär?]]; validate wirft bei Fehlern. Ergebnis: {value, form} oder null. */
export function dialog(title, html, buttons = [['ok', 'OK', true]], validate = null) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${html}<div class="err"></div><menu>${buttons[0][0] === 'close' ? '' : '<button type="button" data-cancel>Abbrechen</button>'}${buttons.map(([v, l, p]) => `<button value="${v}" class="${p ? 'pri' : ''}">${esc(l)}</button>`).join('')}</menu></form>`;
    document.body.append(d);
    let result = null; const form = d.querySelector('form');
    // Enter im Formular soll die primäre Aktion auslösen, nicht die erste Schaltfläche
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input,select')) { e.preventDefault(); d.querySelector('.pri')?.click(); } });
    d.querySelector('[data-cancel]')?.addEventListener('click', () => d.close());
    form.addEventListener('submit', (e) => {
      const data = Object.fromEntries(new FormData(form)), value = e.submitter?.value;
      try { result = { value, form: data, extra: validate?.(data, value) }; } catch (err) { e.preventDefault(); d.querySelector('.err').textContent = err.message; }
    });
    d.addEventListener('close', () => { d.remove(); resolve(result); });
    d.showModal(); d.querySelector('input,select,.pri')?.focus();
  });
}
export const message = (title, text) => dialog(title, `<p>${esc(text)}</p>`, [['close', 'Schließen', true]]);
