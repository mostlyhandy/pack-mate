# Pack Mate

**[Open Pack Mate](https://pack-mate.mostlyhandy.workers.dev/)** · [Web preview notes](https://github.com/mostlyhandy/pack-mate/releases/tag/v0.1.0-preview.1) · [Changelog](CHANGELOG.md) · No account needed

Pack Mate creates packing checklists from a trip's travel mode, purpose, climate, duration, distance, companions, and photography gear. It comes with seven trip presets and 196 editable item templates across 16 categories.

Track packing progress, departure countdowns, and time in guided packing. On return, a separate checklist tracks everything you packed outbound plus items you picked up during the trip. Add a destination to see the Open-Meteo forecast and use the forecast’s suggested climate or choose your own.

## On your phone

Open Pack Mate online the first time. In Safari, choose **Share → Add to Home Screen**, enable **Open as Web App** and launch it from that icon. Wait for **Ready offline** on the trip list before disconnecting. Try reopening the app in airplane mode before you travel.

Trips and custom packing rules live in this browser’s IndexedDB. No account or sync service is required. A Home Screen installation, another browser or another site address can have separate storage. Site data can be cleared or evicted. Save a JSON backup with **Export trip** before switching devices or clearing data. **Import trip** creates a separate copy. The file contains your trip, notes and both checklists. It does not include your template library.

Weather is optional. City searches and requested forecasts send the search text or destination coordinates to [Open-Meteo](https://open-meteo.com/). Skip the destination and choose a climate manually when offline.

![Trip checklist on a phone-sized display](docs/packing.png)

## Development

Use Bun and Node.js 22.18 or later.

```sh
bun install --frozen-lockfile
bun run dev:web
bun run typecheck
bun run check:effect
bun run test
bun run build:web
bun run preview:web
```

Run `bun run smoke:electron` for the desktop end-to-end check. On headless Linux use `xvfb-run -a bun run smoke:electron`. It builds the app, uses a temporary profile and a local weather fixture, and reopens the profile to check the saved trips.

`bun run package:mac` builds the DMG and ZIP on a Mac. Build output goes to `out/` and packages go to `release/`.

### Web build

`bun run dev:web` runs the browser UI with local storage and no service worker. Use `bun run build:web` followed by `bun run preview:web` to exercise the offline production build.

Publish **only** the contents of `dist/web` together on a static HTTPS host. Serve the app at a stable URL ending in a slash. Relative links and the worker scope support a subdirectory. Revalidate `sw.js` and `index.html` on each visit. When releasing or rolling back, replace the full build and close all app tabs so the new worker can activate. The cache stores versioned app files separately from trips.

Run `bunx playwright-core install chromium webkit` once. `bun run smoke:web` checks the production app at a nested path using a disposable Chromium profile. `PACK_MATE_WEBKIT=1 bun run smoke:web` runs the same flow with WebKit. Each creates a trip, disconnects, updates both packing lists, opens a fresh tab offline and transfers a JSON backup to an isolated second browser profile. Also check installation and restart on an iPhone before a stable release.

## Packing rules

Conditions in a group must all match. Add an alternative group to include the item when any of its groups matches. Quantity expressions support `{days}`, arithmetic, parentheses, `min`, `max`, `ceil`, and `floor`. A date range includes both the departure and return dates. If dates are missing, the selected duration supplies the number of days.

Checklist items belong to the trip that generated them. Editing or resetting item templates changes how future trips are generated.

You can export a trip as JSON from its checklist and import it as a separate trip from the Trips screen. The file includes item edits, both packing states, and guided packing time.

## Existing databases

On its first launch, Pack Mate looks for `packmate.db` in the previous `com.nvc.packmate` or `NVC Pack Mate` application-data directory. On Linux it checks the XDG data directory and the Electron app-data directory. It copies the database and any SQLite journal into the new Pack Mate user-data directory, checks that the source files stayed stable during the copy, and upgrades the private copy. If an upgrade fails, the app reports the error and can retry on its next launch.

## Design and feedback

The packing rules run on the device. The browser saves each edit in an IndexedDB transaction. The service worker caches the app separately, so replacing a build does not replace a trip. The desktop code remains here for people migrating an older checklist. The web app is the release target.

This is an early web release. Offline flows have been exercised in Chromium and WebKit at phone widths. Installation on an iPhone still needs a real-device check. Keep an exported copy of your trip.

[Report a bug](https://github.com/mostlyhandy/pack-mate/issues/new/choose) with your browser, device and steps to reproduce. Use a made-up trip and leave out personal details. For security problems, [send a private report](https://github.com/mostlyhandy/pack-mate/security/advisories/new).

[Ask a question](https://github.com/orgs/mostlyhandy/discussions/categories/q-a) or [share a feature idea](https://github.com/orgs/mostlyhandy/discussions/categories/ideas). Put “Pack Mate” in the title so other travelers can find it.

Small, focused fixes are welcome. Read [how to contribute](https://github.com/mostlyhandy/.github/blob/main/CONTRIBUTING.md) and [how to check a change](AGENTS.md) first. Please discuss new features before building them.

[MIT license](LICENSE) · [Mostly Handy](https://github.com/mostlyhandy)
