# Maintenance handover for a new chat

The owner can simply ask “Read the Nocturne Notes repositories.” This is persistent context, not authorization to modify anything. This public handover contains the complete public-release context; if the owner has authorized access to private development records, read the private handover too, without disclosing its contents.

## Read and verify first
Read root AGENTS.md, START-HERE-GITHUB.md, both READMEs, [release status](08_WORK_PLAN.md), [documentation index](00_START_HERE.md), [passport](01_PASSPORT.md), [design lock](02_DESIGN_LOCK.md), [functional specification](03_FUNCTIONAL_SPEC.md), [architecture](04_ARCHITECTURE.md), [NS format](05_NS_FORMAT.md), [build](06_BUILD_GITHUB.md), [QA](07_QA_ACCEPTANCE.md), [risks](10_RISKS_AND_DECISIONS.md), [refinements](11_AGREED_REFINEMENTS.md), [user guide](USER_GUIDE.md) and [changelog](CHANGELOG.md). Inspect the relevant actual source, package lock, tests and Windows workflow. Verify the current default branch, Git blobs, releases/assets and CI results rather than assuming old status is current. Explain results plainly, in Russian if the owner writes Russian. Do not ask for facts already recorded. Ask only for necessary missing authorization or information.

## Stable baseline
The 2.5.0 release is complete and its agreed checklist is closed. About and topics were verified; the owner confirmed the final social preview upload. Do not reopen completed tasks, rebuild or modify the application without a new explicit request. Verify current state before future work.

Public repository: https://github.com/Chatonaut/Nocturne_Notes. Main is the public stable snapshot; public releases v2.0.0 and v2.5.0 and CI runs #1 and #2 are retained. The 2.5.0 release and independent Windows build #2 succeeded on 27 November 2026. Build commit: 725c9d469c5bbb90e261cfdf310243a3156d2a6e. Documentation changes do not require new Windows builds. See [release status](08_WORK_PLAN.md) for links and exact hashes. Verify current state before declaring a task completed.

Freeze 34 reviewed blobs using scripts/verify-release-freeze.js. The accepted UI, geometry, artwork, behavior, runtime versions and package identity must not change without explicit approval. Windows 11 x64, Electron 45.5.0, SQLCipher Community 4.20.0, static OpenSSL 3.6.5. Current .ns marker remains nocturne-notes-v1, SQLite schema version 1; optional protected SQLCipher projects. No backward-compatibility or migration work for older versions is planned. Never erase existing profiles. Setup and Portable provide the same features, with separate fixed profiles and app IDs; filenames Nocturne Notes Setup.exe and Nocturne Notes Portable.exe, description Minimalist note editor, metadata 2.5.0. GitHub normalizes spaces in release asset names; compare hashes by edition. See the functional spec for the complete behavior.

## Current product tagline

The official tagline for new Nocturne Notes product copy is **“A home for your thoughts”** (without a final period). **“A quiet space for your thoughts”** is no longer the current tagline. Existing 2.5.0 release materials may still show the former wording; do not change accepted release assets or the public page unless the owner explicitly requests a separate refresh.

## Testing and release discipline
Use isolated synthetic projects/profiles and disposable Windows runners for installer tests. Keep current-format, native dependency audit, security, UI, functional, packaging and actual installer/Portable gates; never weaken a failed assertion. No repeat extended load/comparative runs for unchanged stable 2.5.0. Existing benchmark scripts are available for deliberate, approved future measurement. Do not imply full-program coverage or perfect security. Build independently from the public source; never copy private history, links, IDs, logs or credentials. No force pushes, unapproved publishing or destructive cleanup. Keep previous releases and verified assets. Future changes require agreed scope, a separate branch, tests, updated bilingual documentation and acceptance before release.

## Maintenance
Keep EN/RU handover, status, changelog and relevant documents up to date whenever approved work changes them. Distinguish source changes from documentation and administrative settings. Report exact commits, verified CI and release results, outstanding items and access limits. Do not claim completion for pending work or promise work in the background. The project is documented so a new chat can continue from the repositories, not from remembered conversation.
