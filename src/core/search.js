/** Wandelt OCR-Wörter (unrotierte Seitenkoordinaten in pt) in das Text-Item-Format für Auswahl & Suche um. */
export function ocrWordsToItems(words) {
  if (!Array.isArray(words) || !words.length) return [];
  return words
    .filter((w) => w && typeof w.text === 'string' && w.text.length && w.w > 0 && w.h > 0)
    .map((w) => ({
      str: w.eol ? w.text : `${w.text} `,
      hasEOL: !!w.eol,
      quad: [[w.x, w.y], [w.x + w.w, w.y], [w.x + w.w, w.y + w.h], [w.x, w.y + w.h]],
    }));
}

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function subQuad(quad, t0, t1) {
  if (!quad || quad.length !== 4) return null;
  const [p0, p1, p2, p3] = quad;
  return [lerp(p0, p1, t0), lerp(p0, p1, t1), lerp(p3, p2, t1), lerp(p3, p2, t0)];
}

/**
 * Sucht `query` (ohne Groß-/Kleinschreibung) in Seiten-Text-Items `[{str, hasEOL?, quad}]`.
 * Liefert Treffer als `[{quads}]` in unrotierten Seitenkoordinaten.
 */
export function findInPage(items, query) {
  const needle = String(query ?? '').toLowerCase();
  if (!needle || !Array.isArray(items) || !items.length) return [];
  let hay = '';
  const map = []; // Zeichenindex -> { idx, off } (-1 für eingefügte Trennzeichen)
  for (let i = 0; i < items.length; i++) {
    const it = items[i], str = String(it?.str ?? '');
    if (i > 0 && hay.length && !/\s$/.test(hay) && str.length && !/^\s/.test(str)) {
      hay += ' ';
      map.push({ idx: -1, off: 0 });
    }
    for (let j = 0; j < str.length; j++) {
      const lower = str[j].toLowerCase();
      hay += lower;
      for (let k = 0; k < lower.length; k++) map.push({ idx: i, off: j });
    }
    if (it?.hasEOL) {
      hay += '\n';
      map.push({ idx: -1, off: 0 });
    }
  }
  const hits = [];
  let pos = 0;
  while ((pos = hay.indexOf(needle, pos)) !== -1) {
    const end = pos + needle.length;
    const touched = new Set();
    let firstOff = -1, lastOff = -1;
    for (let p = pos; p < end; p++) {
      const m = map[p];
      if (!m || m.idx < 0) continue;
      if (!touched.size) firstOff = m.off;
      touched.add(m.idx);
      lastOff = m.off;
    }
    let quads = [];
    if (touched.size === 1) {
      const [idx] = touched;
      const it = items[idx], len = String(it?.str ?? '').length;
      if (it?.quad && len > 0) {
        const q = subQuad(it.quad, Math.max(0, firstOff / len), Math.min(1, (lastOff + 1) / len));
        if (q) quads.push(q);
      }
    } else {
      for (const idx of touched) {
        if (items[idx]?.quad) quads.push(items[idx].quad);
      }
    }
    if (quads.length) hits.push({ quads });
    pos = end;
  }
  return hits;
}
