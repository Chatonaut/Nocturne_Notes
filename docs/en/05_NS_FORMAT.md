# Project format

A local `.ns` file uses the `nocturne-notes-v3` format marker and the current schema implemented in `storage-v3.js`. Projects have stable identity and revision state. Notes, folders and tags have their own identities. Pinning, trash and protected recovery are saved with the project. Unencrypted projects are SQLite databases. Protected projects use SQLCipher with password-derived keys and integrity checks. Other formats are rejected without migration. Close a project before copying it at the filesystem level. [Architecture](04_ARCHITECTURE.md) · [User guide](USER_GUIDE.md).
