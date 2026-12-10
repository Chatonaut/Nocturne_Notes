<p align="center"><img src="assets/nocturne-brand-mark.png" width="84" alt="Nocturne Notes logo"></p>
<h1 align="center">Nocturne Notes</h1>
<p align="center"><strong>A home for your thoughts</strong><br>Local notes, working projects, and drafts in one Windows app</p>
<p align="center"><a href="https://github.com/Chatonaut/Nocturne_Notes/releases/latest"><img alt="Latest stable release" src="https://img.shields.io/github/v/release/Chatonaut/Nocturne_Notes?color=7657a8&amp;logo=github"></a> <a href="https://github.com/Chatonaut/Nocturne_Notes/actions/workflows/windows.yml"><img alt="Windows build" src="https://github.com/Chatonaut/Nocturne_Notes/actions/workflows/windows.yml/badge.svg?branch=main"></a> <a href="docs/en/01_PASSPORT.md"><img alt="Windows 11 x64" src="https://img.shields.io/badge/Windows-11%20x64-2f6ba1?logo=windows"></a> <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-378069"></a> <a href="docs/en/USER_GUIDE.md"><img alt="English and Russian" src="https://img.shields.io/badge/languages-EN%20%2F%20RU-656090"></a></p>
<p align="center"><a href="docs/en/04_ARCHITECTURE.md"><img alt="Local first" src="https://img.shields.io/badge/storage-local%20files-5b487f?logo=sqlite"></a> <a href="docs/en/05_NS_FORMAT.md"><img alt="SQLCipher" src="https://img.shields.io/badge/protection-SQLCipher-3e746e"></a> <a href="docs/en/04_ARCHITECTURE.md"><img alt="Built with Electron" src="https://img.shields.io/badge/desktop-Electron-24536b?logo=electron&amp;logoColor=white"></a></p>
<p align="center"><a href="https://github.com/Chatonaut/Nocturne_Notes/releases/latest/download/Nocturne.Notes.Setup.exe"><img alt="Download Setup" src="https://img.shields.io/badge/Download-SETUP-7555ac?style=for-the-badge&amp;logo=windows&amp;logoColor=white"></a> <a href="https://github.com/Chatonaut/Nocturne_Notes/releases/latest/download/Nocturne.Notes.Portable.exe"><img alt="Download Portable" src="https://img.shields.io/badge/Download-PORTABLE-4e435f?style=for-the-badge&amp;logo=windows&amp;logoColor=white"></a></p>
<p align="center"><a href="README.md">English</a> · <a href="README.ru.md">Русский</a> · <a href="docs/en/USER_GUIDE.md">User guide</a> · <a href="docs/en/CHANGELOG.md">Changelog</a></p>

<p align="center"><img width="1280" src="docs/media/readme-hero-en.jpg" alt="A quarterly delivery plan in Nocturne Notes 3.1 with a milestone table and a launch checklist"></p>

<p align="center">A product team’s quarterly plan in the dark theme</p>

---

## Meet Nocturne Notes

Nocturne Notes is an open-source Windows 11 editor for everyday notes. Create a project for a trip, a class, or a job, sort its notes with folders and tags, and pin what you need close at hand. Each project is a local <code>.ns</code> file and works offline.

**On this page** · [Features](#features) · [Screenshots](#screenshots) · [Download](#download) · [First project](#first-project) · [Storage and privacy](#storage-and-privacy) · [Documentation](#documentation)

## Features

| | What you can do |
|:--|:--|
| **Rich-text editor** | Format selected text with the floating toolbar. Add tables, checklists, lists and links. Use text colors, highlighting and case conversion. |
| **Folders and tags** | Group notes in folders, pin the ones you need, add tags, and filter or sort the list. |
| **Attachments** | Attach original files with the paperclip or by dragging them in. Files stay inside the `.ns` project when it is copied or backed up. Open a file or save a copy from the attachment panel. [Learn more](docs/en/USER_GUIDE.md#attachments-and-optimization) |
| **Read-only** | Protect a note from accidental edits through its context menu. |
| **Find and replace** | Search the open note, the whole project or the filtered set. Move through matches with the keyboard. |
| **Quick Capture** | Open a small entry form from a global shortcut and save a thought into the project. Enable and configure the shortcut in Settings. |
| **Import and export** | Import TXT and Word DOCX. Export notes as TXT, HTML or Markdown. |
| **Backups and encryption** | Schedule copies to a local folder. Set a password and locking rules for projects that need protection. |
| **Workspace** | Choose the light or dark theme and set type and spacing. Collapse the sidebar, use focus mode, or show the optional word and character count. |

## Screenshots

<table><tr><td width="50%" valign="top"><img src="docs/media/search-en.png" alt="Find and replace across the project in light mode"><br><strong>Project search</strong><br>Choose a search scope and move through matches in the sidebar.</td><td width="50%" valign="top"><img src="docs/media/tags-en.png" alt="Assigning and managing tags on a note"><br><strong>Note tags</strong><br>Assign existing tags and create new ones in the same dialog.</td></tr></table>

## Download

**Requirements** · Windows 11, x64. English and Russian interface.

| Setup | Portable |
|:--|:--|
| **[Nocturne.Notes.Setup.exe](https://github.com/Chatonaut/Nocturne_Notes/releases/latest/download/Nocturne.Notes.Setup.exe)** | **[Nocturne.Notes.Portable.exe](https://github.com/Chatonaut/Nocturne_Notes/releases/latest/download/Nocturne.Notes.Portable.exe)** |
| Per-user installation, shortcuts and <code>.ns</code> file association. | Runs directly without installation and keeps a separate settings profile. |

[Release files](https://github.com/Chatonaut/Nocturne_Notes/releases/latest) · [SHA-256 checksums](https://github.com/Chatonaut/Nocturne_Notes/releases/latest/download/SHA256SUMS.txt) · [Install and verify the download](docs/en/USER_GUIDE.md)

## First project

1. Create a project from the logo menu and save its <code>.ns</code> file where you want to keep it.
2. Add a note with **+**. Use the folder button to make a folder and the note menu to assign tags.
3. Select text to format it. Press **Ctrl+F** to open search.

The [user guide](docs/en/USER_GUIDE.md) covers settings and keyboard shortcuts.

## Storage and privacy

- **Local files.** A project contains its notes, folders, tags, and trash. Setup and Portable have separate profiles.
- **Per-project protection.** SQLCipher encrypts the contents of a protected project. Optional locking can trigger on inactivity or the Windows lock screen.
- **Backups and exports.** Project copies go to the folder you choose. Plain-text exports remain readable, and a lost password cannot be reset.

[Project file format](docs/en/05_NS_FORMAT.md) · [Limits of protection](docs/en/10_RISKS_AND_DECISIONS.md)

## Documentation

| For users | For developers |
|:--|:--|
| [Guide and keyboard shortcuts](docs/en/USER_GUIDE.md) | [Architecture](docs/en/04_ARCHITECTURE.md) |
| [What’s new in 3.1](docs/en/CHANGELOG.md) | [Build and verify on Windows](docs/en/06_BUILD_GITHUB.md) |
| [Project format](docs/en/05_NS_FORMAT.md) | [2.5 vs. 3.0 performance comparison](docs/benchmarks/3.0.md) |
| [Documentation index](docs/en/00_START_HERE.md) | [Maintenance handover](docs/en/09_NEW_CHAT_PROMPT.md) |

## Feedback

[Report a problem or suggest an improvement](https://github.com/Chatonaut/Nocturne_Notes/issues). Include reproduction steps, the app version and edition, and your Windows version. Use sample notes to demonstrate the issue.

## License

[MIT](LICENSE). Third-party notices are included in the builds.
