# Handover for a new maintenance chat

Start with [the documentation index](00_START_HERE.md), [the release notes](../../RELEASE_NOTES.md), [architecture](04_ARCHITECTURE.md) and [Windows verification](06_BUILD_GITHUB.md). Confirm the current `main`, latest stable tag and Actions results. Inspect the relevant source and tests before editing. Preserve application behavior, project files, profiles and published releases. Use a separate branch for changes and synthetic data for testing. No releases or destructive cleanup without the owner's authorization. Maintain both English and Russian documentation.

The shipping application uses the 3.0 project format. Older files must retain their original application and backups. Exercise both Setup and Portable on Windows for relevant changes; the installer smoke requires a disposable runner. Record exact commits, workflow results, test limits and outstanding manual checks. Public documentation must remain usable independently of private development history.

See the [release status](08_WORK_PLAN.md) for the 3.0 build record and the [benchmark report](../benchmarks/3.0.md) for the measurement setup and raw results.
