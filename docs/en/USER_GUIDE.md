# Nocturne Notes 3.0 user guide

## Install or run

The release supports Windows 11 x64 with English and Russian interfaces. Setup is a per-user installer. Portable runs without installation and has separate preferences and recovery. Projects are local `.ns` files.

The official downloads are [Nocturne.Notes.Setup.exe](https://github.com/Chatonaut/Nocturne_Notes/releases/download/v3.0.0/Nocturne.Notes.Setup.exe) and [Nocturne.Notes.Portable.exe](https://github.com/Chatonaut/Nocturne_Notes/releases/download/v3.0.0/Nocturne.Notes.Portable.exe). Verify with the release's SHA256SUMS.txt. Unsigned executables can trigger a Windows publisher warning.

In PowerShell run `Get-FileHash -Algorithm SHA256 'Nocturne.Notes.Setup.exe'` or substitute the Portable filename. Setup registers the project extension and adds shortcuts. Portable keeps data in AppData. Uninstall preserves projects and preferences.

## Projects, folders and notes

Use the logo menu to create or open a project. Use the two sidebar creation buttons for folders and notes. To create a root note, use the sidebar note button. To add a note to a folder, use the folder's context menu. Use the note context menu to assign or create tags, move, pin, duplicate or delete the note. Deleted notes remain in the project's trash until permanently removed. The sidebar tools menu contains filters, sorting and tag management.

Nocturne Notes 3.0 uses its own project format. An existing project created in an earlier generation must be opened in that generation. To carry over content, export notes to TXT and import those files into a new project. Plain-text transfer preserves text and loses rich formatting and project metadata. Keep originals and backups.

## Write, search and import

Select text to reveal formatting, lists, tables, links, text color and highlighting. Use the highlighter palette's None option to clear highlighting. Table controls can add or remove rows and columns, select the whole table or remove it. Search scope is Note, Project or Filter. The project menu imports TXT and DOCX and exports the active note as TXT, HTML or Markdown. The DOCX importer does not reproduce page layout, images or all Word formatting.

## Protect and back up

Set a password from Project protection or the title-bar lock. Passwords must have at least eight Unicode code points. Use the same lock to conceal an open protected project. Keep the password and a verified backup. There is no password reset. SQLCipher protects content in a protected project, including recovery inside that project. Filenames, clipboard contents, plain exports and earlier copies may still be visible. Closing to the tray is separate from locking. Optional idle and Windows lock-screen locking are in Settings. Configure a backup directory before enabling scheduled backups, and open a verified copy if you need to restore one. Work on one project in one process at a time.

## Settings and shortcuts

Settings contains Editor, Saving, Security and Application tabs. The initial setup uses dark theme, English, body 17 px, title 20 px, line spacing 1.1, visible note titles and one-minute autosave. Folder counts, word counts, spellcheck, tray, automatic updates, optional locking, backups and global shortcuts are off initially.

| Keys | Action |
|---|---|
| Ctrl+N / Ctrl+Shift+N | New note / project |
| Ctrl+O | Open a project |
| Ctrl+S / Ctrl+Shift+S | Save / Save As |
| Ctrl+F / Ctrl+H | Find / replace |
| Enter / Shift+Enter in search | Next / previous match |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+B / Ctrl+I / Ctrl+U | Bold / italic / underline |
| Ctrl+Backslash | Toggle sidebar |
| Ctrl+, | Settings |
| Ctrl+Shift+L | Project protection or lock |
| F11 / Esc | Enter / leave focus mode |
| Ctrl+Alt+N | Main window, if enabled in Settings |
| Ctrl+Alt+Shift+N | Quick Capture, if enabled in Settings |

Global shortcuts can be changed in Settings. The main-window shortcut can hide the window again when tray mode is enabled.
