<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# Testing

Which tests a ticket needs, where they live and how to run them. The rules for writing a good test
(what to test, never sleeping or polling, browser-test patterns) are in
[docs/internals/testing.md](../internals/testing.md) and apply to every tier here.

## Tiers

Every ticket's Test Plan lists each tier, with `N/A - reason` where one genuinely does not apply.

| Tier            | What                                                                                                                                                                                                              | Tool and location                                                                                                  | Run with                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| 1. Unit         | Pure logic: parsing, reducers, schema decoding, edit-document operations                                                                                                                                          | Vitest via Vite+ (`*.test.ts` next to the code); pytest for the engine once it exists                              | `vp test run <files>`        |
| 2. Edge cases   | The failure paths the ticket names: empty, huge, odd frame rates, variable frame rate, silent or missing audio, offline, missing model, bad or revoked key, cancel mid-way, disk full, old documents and settings | Same files as Tier 1, in their own `describe`                                                                      | `vp test run <files>`        |
| 3. End to end   | A full user flow in the running app                                                                                                                                                                               | Playwright (`playwright`) driving the web build in headless Chromium, `e2e/**/*.spec.ts`; Electron later (S7V-053) | `pnpm e2e -- <spec>`         |
| 4. Golden media | A fixed input clip through the real pipeline, compared with a stored reference                                                                                                                                    | `pnpm test:golden`, built by the first ticket marked `Touches media: yes`, as part of its scope                    | `pnpm test:golden -- <case>` |
| UX screenshots  | Every changed screen in dark and light themes at `1440x900` and the minimum `1180x760`                                                                                                                            | `screenshot()` in an E2E spec, into gitignored `test-results/ux/` (not committed)                                  | per ticket                   |

The planning repo's `tickets/test-map.json` maps each ticket to its commands per tier;
`pnpm ticket:verify -- S7V-XXX` runs them in order: setup, unit, edge, golden, e2e, ux, smoke.
Keep the map and the ticket's Verification Commands in sync.

## End-to-end tests

`pnpm e2e` starts the web build (`dev-runner dev --no-seed`) on a new temp home, runs every
`e2e/**/*.spec.ts` in headless Chromium, stops the server by the process group it started and
deletes the home. `pnpm e2e -- e2e/ux/foundations-ux.spec.ts` runs one spec; other arguments go to
Playwright. It is not part of `pnpm test` or `test:cached`. It needs `pnpm test:browsers:install`
once. Ctrl-C (or SIGTERM, SIGHUP) stops Playwright, every server and their homes. One run at a
time per checkout: a second `pnpm e2e` refuses to start while the first is alive.

- **Synthetic project.** The app never opens this checkout. Each home holds a new git repository
  with no remote (`projects/e2e-project`), added offline before the server starts, and test turns
  write their checkpoints there. Each server runs with `GIT_TRACE2_EVENT`, so git logs every
  command the server starts (`test-results/e2e/git-trace-*`). The run fails if one used this
  checkout, its shared `.git` or the main worktree, or if no command ran in the synthetic project.
- **Free by construction.** The home's settings turn Codex and Claude off and point text generation
  (thread titles) at nothing; chat turns go to `Replay (dev)`. Replay's agent takes no images.
- **Fixtures** (`e2e/support/test.ts`): import `test` and `expect` from there. `app` is a signed-in
  page on an empty new thread, at the `size` (`large` 1440x900, `minimum` 1180x760) and `theme`
  (`dark`, `light`) set with `test.use`. `openApp(browser, { server, network, size, theme })` opens
  more; `newThread(page)` starts another thread; `sendMockedTurn(page, text)` sends one replay
  turn; `openSettings(page, section)` opens a Settings section by its name.
- **Fresh home.** Specs share one server. A spec that needs first-run or empty states calls
  `useFreshHome()` at the top of the file: its tests get their own server on a new home (about
  20 s more).
- **Video projects** (`e2e/support/videoProject.ts`): on a fresh home, `makeVideoProject(server)`
  makes the synthetic project a video project with an empty edit, and `callRpcs(page, calls)` sends
  the server's own requests over the signed-in page's socket, so a spec builds an Editor state
  (such as `makeVersions`) without a model turn.
- **Network log.** Every test records the test browser's requests and, through a test-only Node
  hook (`NODE_OPTIONS=--import`), the requests of every Node process the server starts. It fails on
  a denied host (T3 services, `pingdotgg` URLs, T3's npm package, Clerk, analytics;
  `e2e/support/networkLog.ts`). `network.expectClean({ deny, allow })` checks a stricter list.
  After the servers quit, the run checks their whole logs, fails if a log has no app server in
  it, and prints every recorded host besides this computer (`test-results/e2e/hosts.txt`).
  **Not recorded:** network requests of programs the server starts that are not Node (git,
  ffmpeg, agent CLIs), so the summary covers only the browser and the Node processes.
- **Screenshots.** `screenshot(page, name)` writes `test-results/ux/<name>-<size>-<theme>.png` and
  masks this computer's name. Use synthetic data only.
- **Logs.** `test-results/e2e/`: the server logs (tokens redacted), the network logs and
  Playwright's traces of failed tests.

## Golden media tests

Required for every ticket with `Touches media: yes`. Each case is a short input clip, the operation
(cut list, captions, style, render settings) and a stored reference output. A case passes when:

| Check                        | Tolerance                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| Cut list (in and out points) | Exact, in frames at the project frame rate                                            |
| Frame count and duration     | Exact frame count; duration within one frame                                          |
| Picture                      | SSIM ≥ 0.98 on sampled frames, and a perceptual-hash distance ≤ 6 per frame           |
| A/V sync                     | As in [media-standards.md](media-standards.md#audio-and-video-sync)                   |
| Loudness                     | Integrated loudness within ±0.5 LU of the reference; true peak at or under the target |
| Captions                     | Word timings within one frame of the reference; every caption inside the safe zone    |
| Colour tags                  | Primaries, transfer, matrix and range equal to the reference                          |

A ticket may tighten these; loosening one needs the PO's agreement in the ticket. When a reference
legitimately changes, the PR regenerates it, says why, and attaches before and after frames.

## Test media

- Only clips we shot ourselves, or clips released as CC0-1.0 or CC-BY-4.0 (with attribution), each
  listed with its source, author and licence in the fixture folder's `SOURCES.md`. This matches the
  licence allowlist; CC-BY-3.0, CC-BY-SA and site licences (Pexels, Pixabay) do not qualify.
- **Never client footage or audio** (from any client), CapCut
  library sounds or effects, or anyone else's media without one of those licences, even for a quick
  local test that "won't be committed".
- **Audio and video are never committed.** Each clip is listed in
  [fixtures/media/manifest.json](../../fixtures/media/manifest.json) and downloaded by
  `pnpm media:fetch` into a cache outside the repo (`$S7VIDEO_TEST_MEDIA_DIR`, default
  `~/Library/Caches/s7video-test-media`), checked against its sha256 and size. Synthetic clips come
  from [fixtures/media/synth.ts](../../fixtures/media/synth.ts) into the same cache.
  `pnpm licenses:check` fails if any audio, video or model-weights file is tracked.
- Keep fixtures small: a few seconds, low resolution unless the test is about resolution.
- Model weights are never fixtures. Tests that need a model use a stub, or skip with a clear reason
  when the model is not downloaded.

### Engine golden tests

Python goldens live in `packages/engine/tests/golden/` as `<case_name>_golden.py`;
`pnpm test:golden -- <case-name>` runs one (kebab case maps to the snake-case file). They use
`harness.py` there (probe summary, SSIM, perceptual hash, loudness, cut-list and word-timing
comparison) and its `media("<clip-id>")` fixture, which skips with "run pnpm media:fetch" when the clip
is not in the cache. `pnpm test:golden` fetches or reuses the clips first (`--no-fetch` skips that),
and a full run (no case named) also runs the harness's own tests (`tests/golden/test_*.py`).

`pnpm test:golden -- --python=<absolute path> <case>` runs the Python cases on another interpreter,
such as a packaged app's own (`<app>/Contents/Resources/python/bin/python3.12`, S7V-112). A throwaway
venv on top of it adds only pytest, so the engine, its wheels and its `.pth` come from that runtime,
and nothing is written beside its `.pyc` files. Make `Resources/python` and `Resources/engine` read
only first to prove the app writes nothing into itself.

### Web golden tests

`apps/web/src/**/*.golden.test.ts` run in Chromium (the web config's `golden` project) with the real
player on clips from the test-media cache, served through the `testMediaPath` browser command. They
play media in real time, so they have longer timeouts. `pnpm test:golden` fetches the clips first, as
for the engine cases, and a clip it can't fetch fails the run. Run directly without the clip, a case
skips and names `pnpm media:fetch` as the reason.

#### Real-time goldens

Some web goldens judge real-time playback (presented frames read from `requestVideoFrameCallback`):
`multi-clip-gapless`, `timeline-perf-1000` and `transcript-word-sync`, listed in
`REAL_TIME_GOLDENS` in `scripts/test-golden.ts`. CPU load from outside the test drops their frames,
and that reads as a playback bug (S7V-178). So `pnpm test:golden` runs them last, one file at a
time, and starts each only once the machine is idle:

- **Idle** means at most 50% of all cores' time was busy over a 5 s sample (`os.cpus()`, in
  `scripts/lib/machine-idle.ts`). A CPU sample, unlike the load average, recovers within seconds of
  the other goldens finishing. The golden held at 73–87% real load and with 28 CPU burners on 14
  cores, so half the machine free is a wide margin; 25% was never reached while other agents worked.
  The measure sees CPU time only: it cannot see graphics, disk or memory pressure, which can still
  drop frames on a machine it calls idle.
- The run waits up to 10 minutes in all for its real-time goldens (`--idle-wait=<seconds>` changes
  it). If the machine is still busy then, each one left **fails** with "machine too busy to judge".
  A busy machine is never a pass or a skip, and the tolerances do not change.
- When agents share the machine and take a heavy-run lock (`~/.cache/s7video-heavy.lock`) for
  heavy runs, take it around `pnpm test:golden`. The wait cannot deadlock with it: the holder
  waits for idle while the others sleep on the lock, and the wait's bound ends the run, so the lock
  is released, even when work outside the lock keeps the machine busy.
- `multi-clip-gapless` also checks the frames away from every join (5 or more frames from a
  segment's start or end). There the whole run gets one join's allowance: at most one black or
  frozen frame and no skipped frame. More fails the case as "machine too busy to judge joins, or
  the player drops frames inside a segment" before any join is judged, so load is not blamed on a
  join. The two causes look the same there; if the run found the machine idle, suspect the player.
  Frames within 5 of a join are judged by no check: the join check reads only the one pair across
  the join.
- `timeline-perf-1000` and `transcript-word-sync` have only the idle wait, no busy check of their
  own: a load-dropped frame there still fails as their own check.

Add a new golden that measures real-time playback to `REAL_TIME_GOLDENS`.

## Packaged app checks

The Mac DMG ships the engine, its Python (S7V-112) and its FFmpeg (S7V-016). Until the E2E harness can
launch the Electron app (S7V-053), three scripts check a built app; copy it out of the DMG first, as a user would get it.

- `node scripts/build-engine-runtime.ts --check-app <app>`: every Mach-O needs the minimum macOS in
  `packages/engine/runtime/runtime.lock.json` or older and links only inside the app, `/usr/lib` and
  `/System`; no file, `app.asar` included, names the build Mac's home folder; `LSMinimumSystemVersion`
  matches; the `.pyc` files survived; and the app's Python imports the engine. The DMG build runs
  it on every Apple Silicon app; run it again after signing.
- `pnpm smoke:packaged-engine -- --app <app>` copies the app to a scratch folder with read-only
  `Resources/python`, `Resources/engine` and `Resources/ffmpeg`, starts it with a temp `HOME`,
  `S7VIDEO_HOME` and a system-only `PATH`, and asks its server for `transcribe.models.status` over
  the WebSocket RPC. It passes when the engine log names the bundled Python and FFmpeg (S7V-016), no
  file inside the app changed and no `~/.cache/huggingface` appeared; it stops the app by its own
  PID. `--ffmpeg-dir DIR` passes another ffmpeg and ffprobe instead of the bundled ones.
  `--models-from DIR` clones an `HF_HOME` holding the speech model into the temp data folder, and
  the default profile must then be ready. `--keep` keeps the scratch folder.
- `packages/engine/ffmpeg/check.sh <app>/Contents/Resources/ffmpeg [--render]` checks the FFmpeg
  helper as it ships: links, signatures, no build-Mac paths, licence texts and the LGPL sources in
  `sources/`; `--render` also encodes a captioned test clip. The DMG build runs it on every Apple
  Silicon app.

## Providers and cost

Real agent turns cost money. Use the free `Replay (dev)` provider that `vp run dev` registers to stream
recorded turns through the pipeline and UI; see the
[test-app skill](../../.agents/skills/test-app/SKILL.md). Use a real provider only when the
change depends on its behaviour, with its cheapest model.

## Running tests locally

There is no CI until Sprint 02, so the author and the reviewer run the gates by hand on the head
commit. Browser tests need s7video's own Chromium build: run `pnpm test:browsers:install` once per
machine ([browsers for browser tests](../internals/testing.md#browsers-for-browser-tests)).

```bash
pnpm fmt:check
pnpm lint
pnpm knip:check
pnpm typecheck
vp test run <changed test files>
pnpm test
```

`pnpm test` runs every package's suite. It is slow, and it is required before every PR. Failures
that also happen on the base commit are recorded in the ticket with the base SHA, not ignored, and
the developer decides whether they block ([AGENTS.md](../../AGENTS.md#when-to-stop-and-ask)).
