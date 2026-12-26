# Working on Pack Mate

Pack Mate is an offline packing checklist. The installable web app is the current release. The desktop code remains available for existing checklists and migration. Read the [community guide](https://github.com/mostlyhandy/.github/blob/main/CONTRIBUTING.md) before proposing changes.

## Where things live

- `src/shared/` defines packing rules, trip data, file validation and weather handling. Keep the trip file readable in both clients.
- `src/renderer/` contains the React interface. The browser store uses IndexedDB. Desktop calls cross the preload bridge to the main process and its SQLite store.
- `scripts/offline.ts` and `vite.web.config.ts` build and cache the web app. The cache and saved trips have different lifetimes.

## Checks

Use Bun with the committed lockfile. Start with `bun install --frozen-lockfile`, then run `bun run typecheck`, `bun run check:effect` and `bun run test`. The [README](README.md) covers the tools and browser installation.

For web changes, run `bun run smoke:web` and `PACK_MATE_WEBKIT=1 bun run smoke:web`. For shared workflows or desktop changes, run `bun run smoke:electron` too. Use disposable profiles and made-up trips. Report what actually ran and any missing coverage.

When touching storage or offline behavior, check a second visit and a cold offline reopen. Confirm that both directions of a trip survive export and import, a failed import leaves saved trips intact and an update preserves checked items. Keep optional weather lookup separate from the offline flow.

An install on a physical iPhone needs its own check. Browser emulation alone does not establish Home Screen behavior.
