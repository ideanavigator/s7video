# Open source license notices

The web build emits `third-party-licenses.json` beside `index.html`. The Settings page loads that
static file, so the same artifact works in the web client the server serves and in the desktop app.
It does not depend on the connected environment or an RPC.

## What the build collects

The generator follows installed production and optional dependencies, including dependencies of
workspace packages, and omits first-party `@t3tools/*` packages. The manifest starts from the
web, server, and desktop package manifests. During the web bundle, the generator also checks emitted module ids to catch a bundled
npm import missing from a package manifest.

The build fails when a collected package has no distributable license identifier or contains no
license or notice text. Generated notices use license templates from the pinned SPDX License List,
committed under `third-party-licenses/spdx/`. Builds never fetch them, so a network blip cannot
fail a build. A build fails when a configured template is missing; run `vp run licenses:sync` to
download it, then commit the new file.

## Custom notices and package overrides

The repository-level `third-party-licenses.config.json` holds manually maintained exceptions for
all clients. Add an entry to `customNotices` for adapted icons, fonts, media, native modules, or
another asset that did not come from an npm package:

```json
{
  "name": "asset-name",
  "license": "CC-BY-4.0",
  "generatedNotices": [
    {
      "licenseId": "CC-BY-4.0",
      "preamble": ["Asset by Example Author. Changes: converted to MP3."]
    }
  ],
  "sourceUrl": "https://example.com/source",
  "bundles": ["assets", "web"]
}
```

Each `generatedNotices` item names an SPDX license template and can add `copyrights` or a short
`preamble` for attribution and provenance. Multiple items are joined into one row for software
that vendors separately licensed code. Keep `noticeFile` or `noticeFiles` only when a vendored
source tree already carries an intrinsic license file that should remain beside it. Paths are
relative to the config file. `bundles` controls which generated manifests include the entry and
supplies the label shown to users. Use `includeInBundles` when those differ, such as an optional
server tool that should appear in both client manifests but is not bundled into either client.

The `agent-device` and `expo-device-hub` custom notices take their versions from the
[installer pins](../../apps/server/src/device/deviceToolVersions.json). Keep their package names
in the config; their versions do not need manual updates.

Use `packageOverrides` only when an installed npm archive omits its notice or has incorrect
metadata:

```json
{
  "name": "package-name",
  "version": "1.2.3",
  "generatedNotice": {
    "licenseId": "MIT",
    "copyrights": ["Copyright (c) 2026 Example Author"]
  },
  "license": "MIT",
  "sourceUrl": "https://example.com/package-name"
}
```

For packages containing separately licensed code, use `generatedNotices` with an array of templates instead of `generatedNotice`. The generator includes every notice in the package row.

`version`, `license`, and `sourceUrl` are optional. Omitting `version` applies the override to every
installed version of that package. An override can use `repositoryUrl` instead of `name` when
several packages from one monorepo share the same notice:

```json
{
  "repositoryUrl": "https://github.com/example/project",
  "generatedNotice": {
    "licenseId": "Apache-2.0"
  }
}
```

The generator also reuses an installed sibling package's notice when both packages declare the
same normalized repository and license. A name-and-version override always wins over these
repository fallbacks.

The `@react-grab/cli` override uses the root React Grab repository's MIT license because the CLI's
npm archive omits both its license field and license file. Keep the override until the published
CLI package carries that metadata itself.

## Licence check

`pnpm licenses:check` is the gate for the dependency tree; the notice generator only proves each
package has text to show. It reads `pnpm licenses list --json --recursive` (with and without
`--prod`), fills a missing licence from the matching `packageOverrides` above (an override that
contradicts the package's own declaration fails instead), and fails on any package
whose licence is missing or outside `licenses.allowlist.json`, printing the package and its install
path. Order in `allowed` decides which option of a dual licence is taken; `elections` pins reviewed
choices. Packages outside the list need an ADR and an entry in `licenses.exceptions.json`; an entry
without an ADR, for a package no longer installed, for a version outside its range, or for a
package whose `package.json` licence changed since the review, fails the check. The rules and their
tests are in `scripts/lib/licenses-check.ts`.

The same rules judge the video engine's Python dependencies (S7V-022). The check runs
`python -m s7engine.licences` in `packages/engine`, which lists every distribution in `uv.lock` with
its scope (production when the engine's own dependencies reach it) and the licence its installed
metadata declares: `License-Expression` first, then `License ::` classifiers, then a short `License`
field (`scripts/lib/python-licences.ts`). A locked package that a platform marker keeps off macOS is
listed as not installed and skipped, since it never ships. It needs `uv` and a synced engine
environment (`uv sync --frozen --project packages/engine`).

The Mac app also ships the Python those packages run on (S7V-112): python-build-standalone CPython,
which links OpenSSL, SQLite, bzip2, libffi, xz, mpdecimal, Expat and libuuid into itself. Those
come from `components` in `packages/engine/runtime/runtime.lock.json`, and the same rules judge each
one that ships (`scripts/lib/engine-runtime.ts`). The lock is kept honest at build time:
`scripts/build-engine-runtime.ts` reads the release's `PYTHON.json` and fails if it names a licence,
for CPython or for an extension the runtime keeps, that no component accounts for. bzip2-1.0.6 and
SQLite's "blessing" are allowed by ADR-003 amendment 3. The licence texts ship in the app's
`Resources/python/licenses/`, and each package's in its `.dist-info` folder; the app's notices
point there (`packages/engine/runtime/NOTICE.txt`).

The Mac app ships its own FFmpeg as well (S7V-016): `ffmpeg` and `ffprobe` built from the pinned
sources in `packages/engine/ffmpeg/versions.lock` (FFmpeg, dav1d, FreeType, FriBidi, HarfBuzz,
libass and zimg). `pnpm licenses:check` judges each source's licence against
`licenses.allowlist.json` (`scripts/lib/ffmpeg-helper-licences.ts`). LGPL is allowed only for a
library that ships as its own dylib beside the two programs, so a user can replace it, and a built
helper's `ffmpeg -buildconf` must not turn on GPL, nonfree or version-3 code. The licence texts
ship in the app's `Resources/ffmpeg/LICENSES/`, and the exact sources with the build recipe in
`Resources/ffmpeg/sources/`, which is how the app meets the LGPL's source offer;
`packages/engine/ffmpeg/check.sh` checks both on every packaged app.

The check covers the locked install, not the desktop app's staged `node_modules`:
`scripts/build-desktop-artifact.ts` stages production dependencies with `vp install --prod`, which
resolves versions afresh, so scanning the staged install (or the final `app.asar`) is a follow-up
for S7V-009/S7V-011.
