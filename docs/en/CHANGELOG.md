# Changelog

## 3.1.0

- Added a per-note Read-only action immediately after Rename, with a lock in the document icon slot and an editable duplicate option.
- Added original file attachments, change-case actions and explicit project optimization. Updated the folder and note rows and kept checklist markers aligned with the first line.
- Added verified copies for 3.0 projects, clearer localized errors, recovery tied to a saved note revision and isolated Setup and Portable profiles.

- Standardized checklist spacing and added the shared light-theme search scope border. Numbered and bulleted lists follow the editor line spacing.

- Standardized checklist spacing and added the shared light-theme search scope border. Numbered and bulleted lists follow the editor line spacing.

## 3.0

- Refreshed the Quick Capture window in both themes with a round logo and a red hover and press state for Close.

- Organize projects with folders, pinned notes, tags, filters and sorting. Search and replace in the open note, the whole project or the filtered set.
- Format notes with the floating toolbar, checklists, tables, text colors and highlighting. Optional title, word and character counts, dark and light themes, and seven editor fonts.
- Capture a thought in a small separate window. Enable configurable global shortcuts for Quick Capture and the main window in Settings.
- Import TXT and DOCX files. Export individual notes as TXT, HTML or Markdown. DOCX import preserves supported content and reports skipped elements.
- Keep local scheduled backups, use optional SQLCipher password protection, and configure idle or Windows lock-screen locking. The update check links to the public stable release.

Nocturne Notes 3.0 uses its own project format. An existing project created in an earlier generation must be opened in that generation. To carry over content, export notes to TXT and import those files into a new project. Plain-text transfer preserves text and loses rich formatting and project metadata. Keep originals and backups.

## 2.5.0 — 27 November 2026
- Optional SQLCipher password protection for the full project, including recovery/trash; set, change, remove, lock and unlock. Three-state titlebar lock and Ctrl+Shift+L with immediate privacy mask, retry/cancel on save failure.
- Managed temporary drafts with Save/Don't save/Cancel, recovery of interrupted active draft independent of restore setting, safe cleanup.
- Pinned notes in fixed top group, protected from move/delete, unpinned copies/restores; adaptive context menu.
- Whole-minute autosave 1–20, default 1. Live project search, compact offsets for dense results, capped highlights without limiting navigation, retained DOM rows, safe internal drag, atomic batch replacement and Unicode-aware matching.
- Reliable serialized transitions, verified logical copies, atomic note creation, recovery keyed by file identity, safe hard-link refusal, sidebar rollback and cross-session persistence, sanitized browser import/export. Validated mailto; exports cannot overwrite project files.
- Electron 45.5.0, pinned SQLCipher 4.20.0 Community/OpenSSL 3.6.5, static native build, sandboxed preload, CSP/IPC contracts, hardened fuses, audit, SBOM, coverage and real UI/installer/Portable tests.
- Final optical refinements approved; preserve the design. Both x64 editions: Nocturne Notes Setup.exe / Nocturne Notes Portable.exe, separate fixed profiles, file description Minimalist note editor.

## 2.0.0 — 24 November 2026
First public stable release: NSIS/Portable, separate Start Menu shortcut icon and stable Portable profile, English/Russian, optional tray, local SQLite notes, rich text, search/replace, recovery, trash, bounded undo, focus and always-on-top.

Historical private development records are not additional public versions. Check actual GitHub Releases for publication state.
