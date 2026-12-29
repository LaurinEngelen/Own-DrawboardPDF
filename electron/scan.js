import { lstat, readdir, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';

export const isPdf = (p) => extname(p).toLowerCase() === '.pdf';
const SKIP = /^(\.|\$|node_modules$|__MACOSX$|System Volume Information$)/;

/** Alle PDFs unter root (inkl. Unterordner). Verknüpfungen werden nicht verfolgt, unlesbare Ordner übersprungen. */
export async function scanFolder(root, { max = 5000, depth = 16 } = {}) {
  root = resolve(root); const files = []; let truncated = false;
  const rootName = basename(root) || root, queue = [[root, 0]];
  while (queue.length && !truncated) {
    const [dir, level] = queue.shift(); let list;
    try { list = await readdir(dir, { withFileTypes: true }); } catch (e) { if (dir === root) throw e; continue; }
    list.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
    for (const e of list) {
      if (SKIP.test(e.name)) continue; const path = join(dir, e.name);
      if (e.isDirectory()) { if (level < depth) queue.push([path, level + 1]); else truncated = true; } else if (e.isFile() && isPdf(e.name)) {
        if (files.length >= max) { truncated = true; break; }
        const s = await lstat(path).catch(() => null); if (!s) continue;
        files.push({ path, name: e.name, size: s.size, mtime: s.mtimeMs, chain: [rootName, ...relative(root, dir).split(sep).filter(Boolean)] });
      }
    }
  }
  return { files, truncated };
}
/** Gemischte Auswahl aus PDFs und Ordnern. */
export async function scanPaths(paths, opts) {
  const out = { files: [], truncated: false, failed: [] };
  for (const p of paths) {
    try {
      const path = resolve(p), s = await stat(path);
      if (s.isDirectory()) { const r = await scanFolder(path, opts); out.files.push(...r.files); out.truncated ||= r.truncated; } else if (isPdf(path)) out.files.push({ path, name: basename(path), size: s.size, mtime: s.mtimeMs });
    } catch { out.failed.push(basename(String(p))); }
  }
  return out;
}
