# Project format

A local `.ns` file uses the `nocturne-notes-v3` family marker. The current 3.1 schema sets SQLite `user_version=5`. Notes and trash store `read_only` and `edit_generation`. Recovery records carry a committed note version and the edit generation, so changing the system clock cannot override a later committed edit.

Opening a 3.0 project with schema 3 or an earlier 3.1 candidate with schema 4 offers a separate verified copy at a new path. The original is retained. IDs, formatting, order, folders, tags, trash, capture state, recovery and any read-only flags travel to the copy. Protected copies retain the existing password and use SQLCipher throughout. Builds with schema 3 or 4 reject schema 5. Close a project before copying files with the OS.

Attachments use `attachment_blobs`, `attachment_chunks` and `attachment_refs`. The original bytes are stored in chunks up to 512 KiB. The SHA-256 and length identify unique data within a project. A link belongs to exactly one live note or trash entry. Removing the last link releases its data. Save As, backup and protection changes verify metadata, links and hashes. The note list reads only a count during startup. The Optimize command runs full `VACUUM` on demand after pending edits have been saved.

An empty `notes.title` is an automatic title. The interface displays it in the active language. A manually entered title stays literal, including a title such as “New note”.
