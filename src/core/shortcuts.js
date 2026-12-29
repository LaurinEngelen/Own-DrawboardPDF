/** Einzige Quelle für Tastenkürzel: Handler, Hilfe-Dialog und Doku speisen sich hieraus. [Taste, Aktion, Beschreibung, Gruppe] */
export const SHORTCUTS = [
  ['Ctrl+O', 'open', 'PDF öffnen', 'Datei'], ['Ctrl+S', 'save', 'Speichern', 'Datei'], ['Ctrl+Shift+S', 'saveAs', 'Speichern unter', 'Datei'],
  ['Ctrl+Shift+E', 'exportFlat', 'Reduziert exportieren (Anmerkungen eingebrannt)', 'Datei'],
  ['Ctrl+L', 'library', 'Bibliothek ein/aus', 'Datei'], ['Ctrl+W', 'closeTab', 'Tab schließen', 'Datei'], ['Ctrl+Tab', 'nextTab', 'Nächster Tab', 'Datei'], ['Ctrl+Shift+Tab', 'prevTab', 'Vorheriger Tab', 'Datei'],
  ['Ctrl+Z', 'undo', 'Rückgängig', 'Bearbeiten'], ['Ctrl+Y', 'redo', 'Wiederholen', 'Bearbeiten'], ['Ctrl+Shift+Z', 'redo', 'Wiederholen', 'Bearbeiten'],
  ['Ctrl+C', 'copy', 'Auswahl kopieren', 'Bearbeiten'], ['Ctrl+X', 'cut', 'Auswahl ausschneiden', 'Bearbeiten'], ['Ctrl+V', 'paste', 'Einfügen (auch auf anderer Seite)', 'Bearbeiten'],
  ['Ctrl+D', 'duplicate', 'Auswahl duplizieren', 'Bearbeiten'], ['Ctrl+A', 'selectAll', 'Alles auf der Seite auswählen', 'Bearbeiten'],
  ['Delete', 'delete', 'Auswahl löschen', 'Bearbeiten'], ['Backspace', 'delete', 'Auswahl löschen', 'Bearbeiten'],
  ['Escape', 'escape', 'Auswahl aufheben / Menü schließen', 'Bearbeiten'],
  ['P', 'tool:pen', 'Stift', 'Werkzeuge'], ['H', 'tool:highlighter', 'Textmarker', 'Werkzeuge'], ['E', 'tool:eraser', 'Radierer', 'Werkzeuge'],
  ['L', 'tool:lasso', 'Lasso', 'Werkzeuge'], ['G', 'tool:line', 'Gerade (Shift: 15°-Raster)', 'Werkzeuge'], ['A', 'tool:arrow', 'Pfeil', 'Werkzeuge'],
  ['R', 'tool:rect', 'Rechteck', 'Werkzeuge'], ['O', 'tool:ellipse', 'Ellipse', 'Werkzeuge'], ['T', 'tool:text', 'Text', 'Werkzeuge'], ['V', 'tool:pan', 'Hand (Ansicht bewegen)', 'Werkzeuge'], ['S', 'tool:select', 'Auswählen / Verschieben', 'Werkzeuge'],
  ['[', 'thinner', 'Strich dünner', 'Werkzeuge'], [']', 'thicker', 'Strich dicker', 'Werkzeuge'], ['Q', 'radial', 'Radial-Menü am Mauszeiger', 'Werkzeuge'],
  ...Array.from({ length: 9 }, (_, i) => [String(i + 1), `fav:${i}`, `Favorit ${i + 1}`, 'Werkzeuge']),
  ['M', 'ruler', 'Lineal ein/aus', 'Lineal'], ['Shift+M', 'setsquare', 'Geodreieck/Winkelmesser ein/aus', 'Lineal'],
  ['Alt+ArrowLeft', 'rulerCCW', 'Lineal 1° gegen Uhrzeigersinn', 'Lineal'], ['Alt+ArrowRight', 'rulerCW', 'Lineal 1° im Uhrzeigersinn', 'Lineal'],
  ['Ctrl+R', 'rotateCW', 'Seite 90° rechts drehen', 'Seiten'], ['Ctrl+Shift+R', 'rotateCCW', 'Seite 90° links drehen', 'Seiten'],
  ['Ctrl+N', 'insertPage', 'Notizseite einfügen', 'Seiten'], ['Ctrl+M', 'merge', 'PDF anhängen', 'Seiten'], ['Ctrl+E', 'split', 'Seitenbereich exportieren', 'Seiten'],
  ['Ctrl+Delete', 'deletePage', 'Seite(n) löschen', 'Seiten'], ['Ctrl+Shift+ArrowUp', 'pageUp', 'Seite nach oben verschieben', 'Seiten'], ['Ctrl+Shift+ArrowDown', 'pageDown', 'Seite nach unten verschieben', 'Seiten'],
  ['Ctrl+=', 'zoomIn', 'Vergrößern', 'Ansicht'], ['Ctrl++', 'zoomIn', 'Vergrößern', 'Ansicht'], ['Ctrl+-', 'zoomOut', 'Verkleinern', 'Ansicht'], ['Ctrl+0', 'fitWidth', 'An Breite anpassen', 'Ansicht'],
  ['D', 'dark', 'Lesemodus (dunkel) ein/aus', 'Ansicht'], ['Ctrl+F', 'find', 'Im Dokument suchen', 'Ansicht'], ['Ctrl+B', 'sidebar', 'Seitenleiste ein/aus', 'Ansicht'], ['F11', 'fullscreen', 'Vollbild', 'Ansicht'],
  ['PageDown', 'nextPage', 'Nächste Seite', 'Ansicht'], ['PageUp', 'prevPage', 'Vorherige Seite', 'Ansicht'], ['Home', 'firstPage', 'Erste Seite', 'Ansicht'], ['End', 'lastPage', 'Letzte Seite', 'Ansicht'],
  ['F1', 'help', 'Tastenkürzel anzeigen', 'Ansicht'],
];
const TABLE = new Map(SHORTCUTS.map(([k, a]) => [k, a]));
export function comboOf(e) {
  let key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  // AltGr meldet Ctrl+Alt; auf deutschen Layouts entstehen so [ und ].
  const altGr = e.getModifierState?.('AltGraph') || (e.ctrlKey && e.altKey);
  const symbol = key.length === 1 && !/[A-Z0-9]/.test(key);
  let s = '';
  if ((e.ctrlKey || e.metaKey) && !altGr) s += 'Ctrl+';
  if (e.altKey && !altGr) s += 'Alt+';
  if (e.shiftKey && !symbol) s += 'Shift+';
  return s + key;
}
export const actionFor = (e) => TABLE.get(comboOf(e)) ?? null;
