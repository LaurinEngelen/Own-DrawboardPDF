# PDF Annotator

Werbe- und paywall-freier PDF-Annotator für Windows (Electron, pdf.js, pdf-lib). Arbeitet vollständig offline.

```powershell
npm install
npm start            # App starten
npm test             # Unit- und UI-Tests (UI nutzt unter Windows Microsoft Edge)
npm run test:electron
npm run dist:win     # Installer + portable .exe nach release\
npm run dist:win:zip # Zip ohne Installation nach release\
```

## Bedienung

- **Tabs** ganz oben, `+` für neue PDFs, Überlauf-Menü bei vielen Tabs. Das Icon ganz links (`Strg+L`) wechselt zwischen Bibliothek und Dokument.
- **Bibliothek**: Ansicht nach Ordnern/Kursen oder als Liste. „Hinzufügen“ nimmt mehrere PDFs oder ganze Ordner samt Unterordnern auf. Windows bietet dafür zwei getrennte Dialoge; per Drag & Drop geht beides gemischt. Gespeichert wird in `bibliothek.json` im Benutzerprofil der App, die PDFs bleiben an ihrem Ort.
- **Rechtsklick** auf die Seite öffnet alle Seiten- und Bearbeitungsaktionen. Das Radial-Menü liegt auf `Q` und der Stifttaste, Favoriten auf dem Stern in der Leiste und `1`–`9`.
- **Textfelder** zeigen beim Tippen ein schwebendes Menü für Größe, Farben, Fett und Kursiv.

| Ordner | Inhalt |
|---|---|
| `src/core/` | Logik ohne UI: Geometrie, Annotationen, Lasso, Lineal, Seitenmodell, Bibliothek, Undo, Cache, PDF-Ein-/Ausgabe, Tastenkürzel |
| `src/renderer/` | Oberfläche: Viewer, Werkzeuge, Tabs, Bibliothek, Menüs, Text-Editor, Icons (Lucide, ISC) |
| `electron/` | Hauptprozess und Preload (Dateizugriff, Ordnersuche, atomares Speichern) |
| `tests/` | `unit/` (Node), `ui/` (Chromium/Edge, Electron-Smoke-Test) |

Tastenkürzel: `F1` in der App; Quelle ist `src/core/shortcuts.js`.
