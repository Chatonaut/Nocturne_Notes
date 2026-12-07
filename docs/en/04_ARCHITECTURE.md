# Architecture — 3.0

The Electron main process owns windows, native dialogs, shortcuts and the tray, local project and backup operations, import and export, and the public-release check. Sandboxed renderer windows use explicit preload interfaces. The main process checks sender, arguments and project state. The editor uses browser DOM APIs; the main and Quick Capture views have their own preload and policy.

`storage-v3.js` owns project transactions, notes, folders, tags, pinning, trash, revisions and protected recovery. Plain projects use Node SQLite. Protected files use the compiled SQLCipher Community module against static OpenSSL. The current format identifier is `nocturne-notes-v3`. The application rejects foreign project formats and leaves the original intact. Read `storage-v3.js` for the schema and `tests/storage-v3.test.js` for its storage contract.

`content-policy.js` and `html-content.js` validate editable and exported content. `docx-import.js` reads a bounded set of local ZIP/OOXML entries. Parsing can skip unsupported constructs. Local backups have bounded retention and check file identity before deletion. Avoid parallel writes to a project. Password protection and its limits are described in the [user guide](USER_GUIDE.md).
