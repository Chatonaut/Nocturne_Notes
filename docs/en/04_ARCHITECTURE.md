# Architecture — 3.1.0

The Electron main process owns windows, native dialogs, shortcuts and the tray, local project and backup operations, import and export, and the public-release check. Sandboxed renderer windows use explicit preload interfaces. The main process checks sender, arguments and project state. The editor uses browser DOM APIs; the main and Quick Capture views have their own preload and policy.

`storage-v3.js` owns project transactions, notes, folders, tags, pinning, trash, revisions and protected recovery. Plain projects use Node SQLite. Protected files use the compiled SQLCipher Community module against static OpenSSL. The current format identifier is `nocturne-notes-v3`. The application rejects foreign project formats and leaves the original intact. Read `storage-v3.js` for the schema and `tests/storage-v3.test.js` for its storage contract.

`content-policy.js` and `html-content.js` validate editable and exported content. `docx-import.js` reads a bounded set of local ZIP/OOXML entries. Parsing can skip unsupported constructs. Local backups have bounded retention and check file identity before deletion. Avoid parallel writes to a project. Password protection and its limits are described in the [user guide](USER_GUIDE.md).

The renderer flushes dirty edits before switching projects, locking, or changing a note's mode. Main validates the IPC sender, request and project owner. Storage enforces the edit generation and Read-only mode inside the write transaction. A mode change invalidates pending writes and recovery from the previous generation.

Locking conceals the editor first, then flushes changes and Quick Capture, closes the database and acknowledges the lock. Owner and token checks reject stale acknowledgements. If the renderer crashes, main cancels pending transitions, keeps committed recovery, and reopens the interface with the protected project locked. Project copies are verified before publication. New paths use an exclusive hard-link publication and report a failure on filesystems without that primitive.

## Attachments and project maintenance

The note list reads attachment counts through the reference index. The panel requests names and sizes for the active note. IPC verifies the project session, project ID and active note. The trusted process reads file bytes in bounded chunks and keeps them out of the renderer. Adding a file verifies identity, quota and SHA-256 before committing the reference. Trash and copy operations retain the references transactionally.

Main retains project ownership during attachment operations. Locking conceals the window immediately, cancels transfer, and waits for the transaction to end safely. For on-demand optimization or a copy with attachments, an Electron utility process opens its connection after main closes its own. It verifies file identity, project ID and revision. Main reopens the project and checks those values after the utility process closes.
