/**
 * LRU-Cache mit *harter* Byte-Obergrenze. Speicher wird VOR der Allokation reserviert; passt eine Reservierung
 * auch nach Verdrängung nicht, schlägt sie fehl (Aufrufer rendert kleiner). `bytes > limit` tritt nie auf.
 */
export class PageCache {
  #map = new Map(); // Einfügereihenfolge = LRU-Reihenfolge
  #bytes = 0;
  constructor(limit, onEvict = () => {}) { this.limit = limit; this.onEvict = onEvict; this.peak = 0; this.evictions = 0; }
  get bytes() { return this.#bytes; }
  get size() { return this.#map.size; }
  has(key) { return this.#map.has(key); }
  keys() { return [...this.#map.keys()]; }
  get(key) {
    const e = this.#map.get(key);
    if (!e) return undefined;
    this.#map.delete(key); this.#map.set(key, e);
    return e.value;
  }
  reserve(key, bytes, { pinned = false } = {}) {
    if (!(bytes >= 0)) throw new RangeError('bytes');
    this.delete(key);
    const pinnedBytes = [...this.#map.values()].reduce((s, e) => s + (e.pinned ? e.bytes : 0), 0);
    if (pinnedBytes + bytes > this.limit) return false; // nichts verdrängen, wenn es ohnehin nicht reicht
    this.#evictTo(this.limit - bytes);
    this.#map.set(key, { bytes, value: null, pinned });
    this.#bytes += bytes; this.peak = Math.max(this.peak, this.#bytes);
    return true;
  }
  set(key, value) {
    const e = this.#map.get(key);
    if (!e) return false; // Reservierung wurde zwischenzeitlich verdrängt
    e.value = value; return true;
  }
  pin(key, pinned = true) { const e = this.#map.get(key); if (e) e.pinned = pinned; }
  delete(key) {
    const e = this.#map.get(key);
    if (!e) return false;
    this.#map.delete(key); this.#bytes -= e.bytes; this.onEvict(key, e.value);
    return true;
  }
  /** Neue Grenze gilt sofort – notfalls werden auch gepinnte Einträge freigegeben. */
  setLimit(limit) { this.limit = limit; this.#evictTo(limit); if (this.#bytes > limit) this.#evictTo(limit, true); }
  clear() { for (const k of this.keys()) this.delete(k); }
  #evictTo(target, force = false) {
    if (this.#bytes <= target) return;
    for (const [k, e] of [...this.#map]) {
      if (this.#bytes <= target) return;
      if (!e.pinned || force) { this.delete(k); this.evictions++; }
    }
  }
}
export const canvasBytes = (w, h) => Math.max(1, Math.ceil(w)) * Math.max(1, Math.ceil(h)) * 4;
/** Größter Render-Maßstab ≤ desired, dessen Canvas höchstens maxBytes belegt. */
export function fitScale(wPt, hPt, desired, maxBytes) {
  const max = Math.sqrt(maxBytes / 4 / (wPt * hPt));
  let s = Math.min(desired, max);
  while (s > 0.05 && canvasBytes(wPt * s, hPt * s) > maxBytes) s *= 0.995; // Aufrunden auf ganze Pixel ausgleichen
  return s;
}
