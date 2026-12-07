# Windows build and acceptance checks

Use the Windows Actions workflow in this repository on Windows x64. The pinned workflow installs the lockfile, audits dependencies, compiles the native SQLCipher/OpenSSL module, runs storage, encryption and Electron UI checks, and builds both editions. It also checks the ASAR allowlist, executable icons and native payload, performs a real Portable launch and tests per-user installation, project launch and uninstall data preservation. Run the installer smoke on a disposable Windows runner with no existing association or profile.

Expected assets are `Nocturne.Notes.Setup.exe`, `Nocturne.Notes.Portable.exe` and `SHA256SUMS.txt`. Stable release tags use semantic versioning and the app displays 3.0. Artifacts are built independently in each repository. Use results and checksums from the exact workflow and asset. Publish only authorized releases after the build and verification pass. Keep the older release assets and archival tags available.
