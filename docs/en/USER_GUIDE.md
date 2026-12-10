# Nocturne Notes 3.1.0 user guide

## Install or run

The release supports Windows 11 x64 with English and Russian interfaces. Setup is a per-user installer. Portable runs without installation and has separate preferences and recovery. Projects are local `.ns` files.

The official downloads are [Nocturne.Notes.Setup.exe](https://github.com/Chatonaut/Nocturne_Notes/releases/latest/download/Nocturne.Notes.Setup.exe) and [Nocturne.Notes.Portable.exe](https://github.com/Chatonaut/Nocturne_Notes/releases/latest/download/Nocturne.Notes.Portable.exe). Verify against `SHA256SUMS.txt` from the same release.

In PowerShell run `Get-FileHash -Algorithm SHA256 'Nocturne.Notes.Setup.exe'` or substitute the Portable filename. Setup registers the project extension and adds shortcuts. The editions use `%APPDATA%\Nocturne Notes` and `%APPDATA%\Nocturne Notes Portable`. The 3.0 profiles remain available to 3.0. When keeping both installations, choose a separate Setup directory and expect Windows shortcuts and `.ns` association to follow the most recent installation. Uninstall preserves project files and preferences.

## Projects, folders and notes

Use the logo menu to create or open a project. Use the two sidebar creation buttons for folders and notes. To create a root note, use the sidebar note button. To add a note to a folder, use the folder's context menu. Use the note context menu to assign or create tags, move, pin, duplicate or delete the note. Deleted notes remain in the project's trash until permanently removed. The sidebar tools menu contains filters, sorting and tag management.

When opening a 3.0 project, choose where to save its 3.1 copy. Keep the original for 3.0. The new copy retains notes, formatting and project metadata. A protected copy stays encrypted with the existing password. Projects from earlier generations can be opened in their original application and transferred as TXT.

### Read-only notes

Right-click a note or use its **…** button to open the note menu. Choose **Read-only** immediately after **Rename**. With the note row focused, use the Menu key or Shift+F10, then use the arrow keys and Enter. A lock occupies the note's document icon slot. Choose **Edit** in the same menu to edit the note again.

Read-only allows selection, copying, search, navigation, export, tags, pinning, moving and sorting. It blocks edits to the title and body and prevents deletion, including through a folder deletion. Replace All skips matches in read-only notes and reports how many it skipped. Duplicate creates an editable copy. Project locking and SQLCipher protection apply independently.

## Write, search and import

Select text to reveal formatting, lists, tables, links, text color and highlighting. Use the highlighter palette's None option to clear highlighting. Table controls can add or remove rows and columns, select the whole table or remove it. Search scope is Note, Project or Filter. The project menu imports TXT and DOCX and exports the active note as TXT, HTML or Markdown. The DOCX importer does not reproduce page layout, images or all Word formatting.

Select text and open the editor context menu to change its **Case**. Choose Upper, Lower, Sentence, Title or Invert. Undo reverts the complete selection in one step.

## Attachments and optimization

Open **Attachments** from the note menu or hover at the bottom right of the editor and select the paperclip. Choose a file or drag and drop it. The paperclip on a note row indicates attached files. The **Attachment button** editor setting controls the floating button. Read-only notes allow opening and saving attachments.

The limits are 100 Mb per file and 1 Gb of unique project attachment data including trash. The project stores identical file bytes once, without compression. If only some of the selected files could be attached, Result lists the added files and explains the failures. Save As, backup and password changes preserve attachments inside the `.ns` file. A text export contains the note. Use **Save as…** in the attachment menu to export the original file separately. An external copy of a protected attachment is unencrypted.

To reclaim space after removing data, use **Optimize** immediately after **Save as…** in the logo menu. The application saves edits before maintenance and saves the project after successful optimization.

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
