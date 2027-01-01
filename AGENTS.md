# DrawboardPDF (`Own-DrawboardPDF`)

## Zweck & Stack
- **Ziel:** Werbe- und paywall-freier, 100 % offline-fähiger PDF-Annotator für Windows.
- **Stack:** Electron 45, `esbuild`, `pdfjs-dist` (`^6.5.438`), `pdf-lib` (`^1.17.1`), `lucide-static`.
- **Entscheidung:** Siehe `~/ai-brain/decisions/INDEX.md` (`ADR-003`).

## Modul-Landkarte
- `src/core/` — Reine, UI-freie Logik (Geometrie, Annotationen, Lasso, Lineal, Seitenmodell, Bibliothek, Undo, Cache, PDF-IO, Shortcuts).
- `src/renderer/` — Oberfläche (Viewer, Werkzeuge, Tabs, Bibliothek, Menüs, Text-Editor, Styling).
- `electron/` — Hauptprozess & Preload (`main.js`, `preload.cjs`, `ocr.js`, `scan.js`).
- `scripts/` — Build & Dev-Server (`build.mjs`, `serve.mjs`).
- `tests/unit/` — Schnelle Node-Unit-Tests für `src/core/`.
- `tests/ui/` — UI-Tests (Playwright/Edge) & `electron-smoke.mjs`.

## Befehle (Verifikation vor „Fertig“)
- **Start:** `npm start` (baut & startet Electron)
- **Web-Dev:** `npm run dev:web`
- **Tests:** `npm test` (`npm run test:unit` / `npm run test:ui` / `npm run test:electron`)
- **Build:** `npm run dist:win` / `npm run dist:win:zip` (Output: `release/`)

## Tabus & Hinweise
- Strikte Trennung beibehalten: keine UI-/DOM-Abhängigkeiten in `src/core/`.
- 100 % offline — keine externen CDNs, Fonts oder Online-APIs einbauen.
- Vor/nach Arbeit Git-Sync-Regel in `~/ai-brain/global/AGENTS.md` beachten (Branch: `master`).
