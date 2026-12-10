# Windows build and acceptance checks

Use the Windows Actions workflow in this repository on Windows x64. The pinned workflow installs the lockfile, audits and builds SQLCipher/OpenSSL, runs storage, encryption and Electron tests, and records comparative UI and attachment benchmarks. An ordinary run builds Portable and checks its ASAR, icons, native payload and real launch. The authorized `Release 3.1` commit on `main` builds both editions. To run the same mode manually, dispatch the workflow with `include_setup=true`. This also builds Setup and verifies installation, project launch and data preservation on uninstall on a disposable runner.

Expected assets are `Nocturne.Notes.Setup.exe`, `Nocturne.Notes.Portable.exe` and `SHA256SUMS.txt`. Version 3.1.0 is shown in About, executable version strings and the Windows installed-app entry. The PE fixed version may encode `3.1.0.0`.

Each repository builds its own `Nocturne-Notes-3.1.0-Windows-x64` artifact. Record both successful run IDs and their source SHAs. The build workflow has read-only repository access. After both builds pass, dispatch the separate 3.1 publication workflow with that repository's run ID and exact `main` SHA. The workflow verifies the artifact, creates `v3.1.0`, validates a draft and checks the published downloads. Keep existing releases, tags and their checksums available.
