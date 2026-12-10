# Testing

Rules for writing tests, and for asking for them in review. AGENTS.md summarises them under Writing tests and [docs/engineering/testing.md](../engineering/testing.md) adds the test tiers; keep the three consistent.

## What to test

- Test behavior that can break, such as orchestration and event-sourcing, provider protocol translation, auth and permission guards, persistence and migrations, external-format parsing, race fixes, and the logic a bug fix changed. Leave out tests for what types already guarantee, trivial logic, copy text, smoke runs, mock-call mirrors, callback wiring, and props rendered to static markup.
- Extend before you add. When an existing test or table covers the behavior, add a row or an assertion there. Write a new `it` only when no case fits.
- Test at one layer: the lowest one that fails on `main`. Do not repeat the case in a wrapper test, at each call site, or in web and desktop copies of the same logic.
- In review, ask for a missing test only when it would catch a real regression. Do not ask for one assertion per constant, label, or `switch` case. Flag a new test that breaks the rules above, and name the fix: fold it into the existing case or table, delete it, or keep one layer.
- Backend behavior changes ship with focused tests for that behavior.
- Proof for a bug fix depends on the bug. Logic, data, state, and protocol bugs get a failing test first (the fewest that fail on `main` for that reason, in an existing case of the module's test file where one fits), then the fix. Purely visual bugs (spacing, colour, alignment, a layout shift) get before/after captures as their proof and no test: do not add UI tests for nitpicks, and do not ask for one in review when a capture already shows it. A server-only fix with no visible surface ships the test plus a short runtime transcript.

## Waiting for work

- The server is event-sourced, and side effects run after the command commits. In tests, drain the effect worker (`OrchestrationEffectWorkerV2.drain`) or await the specific persisted event or `Deferred` that marks the milestone. Never wait on sleeps or polling. A test that needs a timeout to pass is wrong. Concretely:
  - `it.effect` runs on a `TestClock`; `Effect.sleep` only advances through `TestClock.adjust`. `it.live` is wall-clock and only for subprocess or network fixtures.
  - No `yieldNow` or `sleep` polling loops. Await the `Deferred`, take from the `Queue`, or drain the worker.
  - No per-test timeout argument or `retry`. The project timeout is the ceiling, and flaky tests are fixed, not retried.
  - A wait that a broken wiring would leave hanging (a store's stream, a domain event, a subprocess) gets a limit that fails fast and says what it waited for: 10 s of real time for an in-process milestone (`Effect.timeoutOrElse`, under `TestClock.withLive` in `it.effect`), and a `timeout` that reports the child's output for a subprocess. The limit only turns a hang into a clear failure; the test must never need it to pass (S7V-125).
  - No `performance.now()` or `Date.now()` deltas. Assert on events and counts, not elapsed time.
  - Browser tests assert through `expect.element` or `vi.waitFor`, never `requestAnimationFrame` or `transitionend`.
  - `vi.mock` factories must not spread a real module that pulls in Shiki or the diff workers.
  - `it.skip` and friends need a tracking issue on the line above: `// quarantine: #1234 <why>`.
  - Lint enforces this: `t3code/no-test-timeout-or-unreasoned-skip`, `t3code/no-frame-waits-in-browser-tests`, `t3code/no-wall-clock-in-tests`, `t3code/no-real-time-wait-in-tests`, `t3code/no-polling-loop-in-tests`.

## Web browser tests

- Web browser tests are `*.browser.test.tsx` or `*.browser.test.ts` and render with `await using screen = await render(...)` from `apps/web/test/render.tsx`. `t3code/require-disposable-render` errors on the old patterns.
  - Acquire what the test drives after mounting (fake timers it advances, spies it sets up after mounting) after the render, so it disposes before the unmount. Anything the first render reads comes before it.
  - A helper that renders and then waits or clicks puts the screen in an `AsyncDisposableStack` and `move()`s it out only on success, so a failed wait still unmounts.
  - `rerender` needs a fresh element on every call.
  - No lifecycle hooks and no module-level mutable state. Shared mock state that `vi.mock` factories read is reset by a `setup()` call at the top of the test.
  - `router` is on by default. Pass `router: false` only with a one-line comment saying why.

  ```tsx
  it("saves on Enter", async () => {
    const onSave = vi.fn();
    using _now = vi.spyOn(Date, "now").mockReturnValue(0);
    await using screen = await render(<TitleEditor onSave={onSave} />, { router: "/threads/1" });
    await userEvent.type(screen.getByRole("textbox"), "Title{Enter}");
    expect(onSave).toHaveBeenCalledWith("Title");
  });
  ```

## Browsers for browser tests

Web browser tests (Vitest's Playwright provider) and the server's `src/preview` tests launch Playwright's headless Chromium. Other projects on the same Mac replace the shared `~/Library/Caches/ms-playwright` with their own Playwright's builds, so the test configs point Playwright at s7video's own folder, `s7video-playwright` in the user cache folder (`~/Library/Caches` on a Mac, `$XDG_CACHE_HOME` or `~/.cache` on Linux; `scripts/lib/playwright-browsers.ts`). An explicit `PLAYWRIGHT_BROWSERS_PATH` wins: the CI and release workflows set it to the `~/.cache/ms-playwright` folder they install into and cache. Run `pnpm test:browsers:install` once per machine and again after a Playwright upgrade: it installs the build each package's Playwright needs, downloads nothing when it is there, and prints the folder and its size. A test run whose build is missing warns with that command before Chromium fails to launch.

Playwright reads the variable once, when it loads, so the configs set it before anything imports Playwright, and only in a Vitest run: builds and dev servers keep their own browser.

## Dev homes start on Replay

A dev server (`vp run dev`) seeds the free `Replay (dev)` provider, and makes it the default model when the home has none, so a new thread in a fresh dev home sends to Replay, not to the first paid provider (S7V-125). A default the developer picked stays, and a Replay turned off is not made the default. Packaged and desktop builds have no dev URL and seed neither. To use Codex in a dev home, see [Codex in a dev home](./providers.md#codex-in-a-dev-home).
