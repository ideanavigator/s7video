<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# s7video fork of T3 Code

s7video is a fork of [T3 Code](https://github.com/pingdotgg/t3code) (MIT, © 2026 T3 Tools Inc.).

|                     |                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------- |
| Upstream repository | `https://github.com/pingdotgg/t3code` (remote `upstream`, push disabled)           |
| Base commit         | `47f2c8d29e981c7723467efe137ee19e91df924e` (`main`, 2026-11-02)                    |
| Fork repository     | `https://github.com/ideanavigator/s7video` (remote `origin`)                       |
| Strip ticket        | S7V-002, commit `fc18985cd` `chore(fork): S7V-002 remove unused apps and packages` |

The removals live in one commit so upstream merges stay reviewable: everything the fork deleted can
be read in that single diff.

## Removed in S7V-002

| Removed                                                                                                                                                                                                 | Why                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile`, `apps/marketing`                                                                                                                                                                         | s7video is a Mac desktop app; no phone client or marketing site.                                                                                                                                              |
| `packages/provider-{cursor,fx,grok,muse,opencode,pi}`                                                                                                                                                   | Not needed; Cursor and Muse also pulled proprietary or extra SDKs (`@cursor/sdk`, `@muse-code/sdk`). Re-add per provider if wanted.                                                                           |
| `packages/source-control-{github,gitlab,bitbucket,azure-devops,forgejo,gitcafe}`                                                                                                                        | No code-hosting integrations. Local git (checkpoints, diffs, worktrees) does not depend on them.                                                                                                              |
| `packages/secret-provider-onepassword`                                                                                                                                                                  | No external secret stores; the 1Password settings dialog went with it.                                                                                                                                        |
| `.repos/` (vendored alchemy-effect and effect-smol, ~21,800 files, 205 MB) and `sync:repos`                                                                                                             | Read-only reference copies, never imported.                                                                                                                                                                   |
| `@cursor/sdk`, `@muse-code/sdk`, `@opencode-ai/sdk` in `apps/server`; Cursor binary staging in `scripts/build-desktop-artifact.ts`, `scripts/lib/cli-external-packages.ts`, `publicHoistPattern`        | Only used by the removed providers, except `undici` in the Cursor list in `cli-external-packages.ts`: the server needs it, and S7V-111 keeps it staged ([details](#packaged-builds-after-the-strip-s7v-111)). |
| Mobile scripts (`mobile-*`, `export-android-icons`, `screenshots:mobile`, `lint:mobile`, ...), mobile CI workflows, `mirror-play-apk.cjs`, the `test-t3-mobile` agent skill, the About → Mobile app row | Only served the mobile app.                                                                                                                                                                                   |
| Mobile-only `pnpm-workspace.yaml` entries (catalog, overrides, patches, `allowBuilds`, release-age exclusions) and their `patches/*.patch` files                                                        | No longer in the dependency graph.                                                                                                                                                                            |
| Provider replay fixtures, testkits and tests for the removed providers                                                                                                                                  | Exercised removed code only. Some generic ACP adapter and usage tests that were written with Grok, Pi or Muse helpers went with them.                                                                         |
| Tests that exercised GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo or GitCafe behaviour (URL parsing, PR linking and sync, host secrets, forks, stacks) in server, client-runtime, web and evals     | With no host registered they fail or wait forever (`PullRequestSyncReactor.test.ts` hung). Generic cases in the same files stay.                                                                              |

Wiring that changed rather than disappeared:

- `apps/server/src/provider/builtInDrivers.ts` registers Codex, Claude, Antigravity and the ACP registry.
- `packages/source-control-definitions` and `packages/secret-provider-definitions` build empty registries.
  The source-control settings page still shows local Git; the host list is empty.
- Credential fields of the removed hosts (`github.tokens`/`signIns`, `gitcafe.token`,
  `bitbucket.accessToken`/`apiToken`) and OpenCode's `serverPassword` stay registered as secret fields
  (`sourceControlHostSecrets.ts`, `settingsSecrets.ts`), so a stale credential in an upstream
  `settings.json` still moves to the secret store and is never sent to clients.
- The secrets settings page (behind `T3CODE_FEATURE_SECRETS`) lists saved secret providers as
  unsupported, with Remove only.
- `AgentSessionScanner` keeps importing Pi session transcripts when a stale enabled `pi` instance
  exists in settings (it inlines the 10-line session-dir lookup that lived in `provider-pi`).
  New Pi instances cannot be created.

## Old settings keep loading

`packages/contracts` treats provider driver kinds, source-control host keys and secret-provider kinds
as open strings, so a `settings.json` from T3 Code that names `cursor`, `github`, `one_password` and so
on still decodes. Unknown entries round-trip untouched; the server has no driver for them, so they do
nothing, and the secrets page lists stale secret providers as unsupported with a Remove button.
Covered by `packages/contracts/src/settings.test.ts` ("ServerSettings from upstream T3 Code").

## Deliberately kept

| Kept                                                                                                                                                                                                                                    | Why                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/source-control-core`, `source-control-definitions`                                                                                                                                                                            | Local git, checkpoints, PR-link parsing and settings types import them.                                                                                                                                                                                                                  |
| `packages/source-control-testing`                                                                                                                                                                                                       | Imported by 3 kept server test files (`PullRequestService`, `SourceControlProviderRegistry`, `SourceControlDiscovery`; about 100 cases).                                                                                                                                                 |
| `native/resource-monitor`                                                                                                                                                                                                               | The server's resource telemetry runs it on macOS.                                                                                                                                                                                                                                        |
| `native/hyprland-snap-shot`, `native/kde-snap-shot`, `apps/desktop/gnome-extension`, `dist:gnome-extension`                                                                                                                             | Linux snap-shot capture; wired into desktop snap-shot code, contracts IPC and web settings. Not self-contained.                                                                                                                                                                          |
| Exports in kept packages that only removed code used                                                                                                                                                                                    | Listed under `ignoreIssues` in `knip.jsonc`. Deleting them would turn every upstream change to those files into a conflict. Prune them only together with upstream. Since 2026-11-03 those files are not checked for new dead exports; S7V-009 replaces this with a per-symbol baseline. |
| Inert code keyed on removed provider names (`"cursor"`, `"grok"`, `"opencode"`, `"pi"`, `"muse"`, `"fx"`), e.g. provider status caching, model manifest entries, usage provider lists and the Cursor Keychain section of the Usage page | No driver reports these kinds, so the branches never run. Kept on purpose so upstream merges apply cleanly.                                                                                                                                                                              |
| Mobile-only lint rules in `oxlint-plugin-t3code`                                                                                                                                                                                        | Inert without `apps/mobile`; they carry their own tests.                                                                                                                                                                                                                                 |
| `@clerk/*` (except the mobile-only `@clerk/expo` catalog entry), `infra/*`, telemetry                                                                                                                                                   | Out of scope here; see below.                                                                                                                                                                                                                                                            |

## Changed later

| Ticket            | Scope                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------- |
| S7V-015           | Done: T3 cloud removed (see below).                                                    |
| S7V-013           | Done: usage data off by default and opt-in (see below). Kept in the code, not removed. |
| S7V-014           | Done: `heic-to` (LGPL) replaced by macOS HEIC decoding (see below).                    |
| S7V-003           | Done: branding from `s7video.config.ts`, own data folder, no T3 endpoints (see below). |
| S7V-004           | Licence notices.                                                                       |
| S7V-006 / S7V-008 | Done: community files and agent rules (see below).                                     |

## Removed in S7V-015

Clerk sign-in, T3 Connect, the managed relay and tunnel, DPoP tokens, guest share links, `t3 connect`,
hosted-app pairing links, `infra/relay` and `infra/task-cache` are gone. The kept code that still
contacted T3's servers now reads its endpoints from the brand config; see
[Still contacts T3](#still-contacts-t3).

| Area             | Removed                                                                                                                                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop          | Clerk bridge and token store, passkey stack, relay-telemetry IPC, Clerk CSP hosts, `@clerk/electron*`, `electron-webauthn`, `electron-store`, `tldts`. Signed macOS builds now use fixed hardened-runtime entitlements with no provisioning profile, team ID or associated domains. |
| Web              | `src/cloud/`, `components/clerk/`, `components/cloud/`, `/connect` page, Connect onboarding, guest share controls, the `app.t3.codes` hosted-app default (pairing and prompt links), `@clerk/*`, `jose` (the server still uses it for Codex sign-in).                               |
| Server           | `cloud/` cloud modules, `relay/`, `guest/`, DPoP and replay markers, `t3 connect`, cloud routes and tunnel startup. `t3 up`/`t3 status` are LAN-only.                                                                                                                               |
| client-runtime   | `relay/`, relay discovery, DPoP token store, relay routes in the connection layer.                                                                                                                                                                                                  |
| contracts/shared | `relay.ts`, `relayClient.ts`, guest stream, connect HTTP API group, relay/DPoP/connect helpers in shared.                                                                                                                                                                           |
| Workflows        | Clerk, relay and provisioning-profile inputs; jobs that read `infra/relay`.                                                                                                                                                                                                         |

### Kept, with reasons

| Item                                                                                                                                                  | Why                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/cloud/{bootService,pinnedRuntime,serviceProtocol,serviceLauncherClient,serviceProtection,servicePreflight,selfUpdate,npmRelease}.ts` | Local boot service, pinned runtime and self-update. None import cloud code; their release source comes from the brand config (below). The folder name is historical. |
| `DesktopClerk.ts` → `DesktopLaunchLinks.ts`                                                                                                           | Deep links, single-instance lock, early user-data path and ChatGPT sign-in handoff lived in the same file.                                                           |
| Auth scopes `relay:*`, session method `dpop-access-token`, token type `DPoP` in contracts                                                             | They are in stored sessions. Old proof-bound sessions are now rejected.                                                                                              |
| Guest-share orchestration events, decider and projection; scheduled-task relay delivery fields; migration 058                                         | They are in the persisted event log and database. Inert.                                                                                                             |
| Machine kind `"cloud"`                                                                                                                                | Means a cloud VM, not T3's cloud.                                                                                                                                    |
| `cloud-connect` pairing subject, `ScheduledTaskWebhookOrigin.relayHookBaseUrl`, `DESKTOP_UPDATE_RESTART_MARKER_FILE`                                  | Inert: nothing issues or reads them. Revoking old `cloud-connect` sessions would write to T3 Code's session store.                                                   |
| Pending guest messages in old threads                                                                                                                 | Nothing can dismiss them now, so such a thread stays waiting. Only possible with T3 Code's data (see Old data).                                                      |

### Old data

Since S7V-003 s7video has its own data folder (`~/.s7video`, dev `~/.s7video/dev`), Electron profile
(`s7video`, `s7video-dev`), app id, URL scheme, CLI shim, boot-service label and socket folder. It
never reads or writes T3 Code's `~/.t3`, profiles or browser storage, so the shared-catalog effect
S7V-015 recorded is gone. The read-side tolerance below stays for upstream merges and costs nothing:

- Old catalogs drop T3 Connect routes, learned Connect profiles, their credentials and
  `remoteDpopTokens` in memory only, and every write keeps an empty `remoteDpopTokens` list.
- Old Clerk token files, the `t3code:cloud-auth` IndexedDB, `__clerk*` keys and the Connect opt-out flag
  are never read.
- Old cloud secrets in the secret store are never read. A test scans the server source for every
  retired secret name and prefix.
- `guestSharingEnabled` in old settings decodes and is dropped.

### Still contacts T3

Nothing T3 owns is contacted by default. S7V-003 moved every endpoint below into
`s7video.config.ts`, where an empty value turns it off:

| Path                                                        | Before                                                    | Now                                                                              |
| ----------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `telemetry/AnalyticsService.ts`                             | T3's PostHog ingest, on by default                        | `telemetry.host`/`key`, empty: sends nothing. Off unless opted in (S7V-013).     |
| `cloud/npmRelease.ts`, polled by clients every 5 minutes    | npm package `t3`                                          | `updates.npmPackage`, empty: no lookup, reports no release.                      |
| `cloud/pinnedRuntime.ts`, `selfUpdate.ts`, `bootService.ts` | `t3` binaries from `github.com/pingdotgg/t3code/releases` | `updates.githubRepository`, empty: install fails before any download.            |
| `cloud/servicePreflight.ts`                                 | `curl https://t3.codes/install.sh`                        | `updates.installScriptUrl`, empty: names `urls.repository` instead.              |
| `cli/update.ts`                                             | `api.github.com/repos/pingdotgg/t3code`                   | `updates.githubRepository`, empty: fails with "has no release feed".             |
| `provider/ModelManifest.ts` (hourly)                        | `raw.githubusercontent.com/pingdotgg/t3code`              | `updates.modelManifestUrl`, empty: bundled manifest only.                        |
| Desktop auto-update feed (`build-desktop-artifact.ts`)      | CI's `GITHUB_REPOSITORY`                                  | `updates.githubRepository` (or `T3CODE_DESKTOP_UPDATE_REPOSITORY`), empty: none. |
| Triage, About, boot error, star prompt, release links       | `pingdotgg/t3code`, `t3.codes`                            | `urls.*` (`ideanavigator/s7video`).                                              |

SSH environments, SSH device hosts and the WSL backend, whose scripts used `~/.t3` on the target,
are removed; see [Removed in S7V-018](#removed-in-s7v-018).

## Removed in S7V-018

s7video is a single-Mac editor, so connecting to other computers and code-hosting pull requests go.
Direct LAN pairing stays: this Mac can still be reached on the local network, and a client can
still pair with another server by link or code. The `REMOTE_ENVIRONMENTS_ENABLED` flag went with
the code it guarded.

| Area           | Removed                                                                                                                                                                                                                                                                                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Packages       | `packages/ssh`, `packages/tailscale`, `@t3tools/shared/remoteEnvironments`.                                                                                                                                                                                                                                                                                                       |
| Desktop        | `src/ssh/`, `src/wsl/`, SSH and WSL IPC, password prompts, the WSL primary and its preflight fallback, the Tailscale endpoint provider and Serve toggle, WSL folder picking. LAN address picking still skips 100.64.0.0/10.                                                                                                                                                       |
| Server         | SSH device hosts (`SshDeviceHost`, `sshDeviceScript`, `localSshDeviceHost`, `device.testHost`), Tailscale Serve at startup and its managed-policy cleanup, `--tailscale-serve*`, `t3 pair --tailscale`, Serve endpoint advertisement, Tailscale SSH open targets, the pull request sync and watch reactors, PR status in git status, and the Create PR step.                      |
| Web            | SSH and WSL environment UI, SSH device host editor, Tailscale HTTPS setup, "Create PR" and "Commit, push & PR" actions, and the pull request settings (auto-settle on merge, keep threads with a PR, merge method, agent credits, PR links, change request templates, review guides, PR sharing, PR keybindings). Tailscale wording and `ts.net` examples are gone from Settings. |
| client-runtime | SSH connection targets, profiles, registrations, gateway and broker; Create PR git actions.                                                                                                                                                                                                                                                                                       |
| contracts      | SSH/WSL desktop bridge methods and schemas, `runningDistro`, Tailscale Serve fields in the desktop exposure state and bootstrap, `SshDeviceHostConfig`, `deviceHosts`, `device.testHost`, the `create_pr` and `commit_push_pr` git actions.                                                                                                                                       |
| Scripts        | `dev --share`, `dev --built`, `scripts/lib/dev-share.ts`.                                                                                                                                                                                                                                                                                                                         |

### Old data

- Desktop settings with `tailscaleServe*`, `wslBackendEnabled`, `wslMode`, `wslDistro` or `wslOnly`
  load; the fields are ignored and dropped on the next save.
- Saved environments with `desktopSsh`, and catalog SSH targets, profiles and their credentials, are
  dropped on read.
- Server settings with `deviceHosts` decode; the list is ignored.
- `VcsStatusResult.pr` stays in the wire schema and is always null.

### Kept, with reasons

| Item                                                                                                                                                                                                                   | Why                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The pull request domain: inbox route, PR panel, review guides, PR RPCs, thread PR links and watches, PR MCP tools, PR routing grants, branch PR lookups                                                                | Deep in orchestration events, projections and the thread UI. Inert without a code host. Its removal is a separate ticket. Kept under the PO rule of 2026-11-05 (planning `tickets/README.md`, "Removing upstream code"). |
| Pull request entry points (sidebar button, "Open pull requests" palette action, branch toolbar PR badge) and the publish flow (Publish repository dialog, "Publish repository..." menu item and quick action; S7V-057) | Hidden while no code host is registered (`apps/web/src/lib/codeHosts.ts`); they come back when one is. Without one, a repo with no remote shows a disabled Push instead of Publish.                                      |
| PR MCP toolkit (about 12 tools, including `watch_pull_request`)                                                                                                                                                        | Still advertised to agents but inert: with no code host no PR URL resolves, and the watch reactor is gone.                                                                                                               |
| `pullRequest.copyNumber` default binding (`mod+shift+k`)                                                                                                                                                               | Inert outside the hidden PR panel; hidden from the keybindings editor.                                                                                                                                                   |
| "Delete merged worktrees" (`worktreeOnMerge`)                                                                                                                                                                          | Still shown so users can turn it off; it never matches a merged PR without a code host.                                                                                                                                  |
| WSL connecting splash, `devRemoteT3ServerEntryPath`, `isWslEnvironment` sidebar grouping parameter                                                                                                                     | Unused service members and fields; kept under the 2026-11-05 removal rule.                                                                                                                                               |
| Settings schema fields for removed PR options                                                                                                                                                                          | Kept so stored settings round-trip; the UI no longer shows them.                                                                                                                                                         |
| Generic "tailnet" route and interface classification, remote open over the host's own sshd (`mdns`)                                                                                                                    | Host classification and editor links, not the Tailscale package.                                                                                                                                                         |
| Desktop backend pool, `preflightFailure`, stdin bootstrap delivery                                                                                                                                                     | Generic backend machinery that WSL used; small upstream diff to keep.                                                                                                                                                    |
| Windows WSL runtime packaging in `build-desktop-artifact.ts`, `RemoteOpenTargetKind` `"tailscale"`                                                                                                                     | Windows packaging and a wire literal; out of scope for an Apple Silicon build.                                                                                                                                           |

## Usage data and diagnostics (S7V-013)

| Path                                                         | Decision                                                                                                                                           |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `telemetry/AnalyticsService.ts`                              | Off by default. Records only with a destination, no policy denial, and the `shareUsageData` setting or `S7VIDEO_TELEMETRY_ENABLED=true`.           |
| `policy/managedSettings.ts`                                  | Refuses `shareUsageData` in a policy's `settings`: only the user can opt in; `limits.telemetry: false` keeps it off.                               |
| Env vars                                                     | `S7VIDEO_TELEMETRY_{ENABLED,HOST,KEY,FLUSH_BATCH_SIZE,MAX_BUFFERED_EVENTS,CHANNEL}`. Upstream `T3CODE_TELEMETRY_*` and `T3CODE_POSTHOG_*` ignored. |
| Desktop shell forwarding                                     | Forwards `S7VIDEO_TELEMETRY_ENABLED` from the login shell instead of `T3CODE_TELEMETRY_ENABLED`.                                                   |
| Settings > Privacy (`apps/web`)                              | New page: privacy-policy link, and the sharing switch only when the server reports a destination.                                                  |
| OpenTelemetry export (`otelEnvironment.ts`, `http.ts` proxy) | Kept: exports only to an endpoint the user sets in Settings or the environment. Unset, nothing leaves the machine.                                 |
| Web client tracing (`clientTracing.ts`)                      | Kept: posts to the local server, which keeps traces for Diagnostics and forwards only to the user's own OTLP endpoint.                             |
| `isRelayTracingEnabled` (`otelEnvironment.ts`)               | Removed: relay tracing went with S7V-015 and nothing called it.                                                                                    |
| `pnpm brand:check`                                           | Also fails on upstream's ingest host or a PostHog project key in any tracked file, tests and allowed paths included.                               |

## Brand config (S7V-003)

- `s7video.config.ts` is the one place for name, ids, bundle id, URL scheme, data folder, CLI name,
  URLs, update endpoints, telemetry target, icon folder, theme files (`themes/*.json`) and credits.
  `packages/shared/src/config/` holds the schema (`brandConfig.ts`) and the active config (`brand.ts`).
- `S7VIDEO_CONFIG=<path>` selects another file at build time; `scripts/lib/brand-config.ts` points the
  bundlers at it and fails the build on an invalid config. Plain-Node runs (`pnpm dev:server`,
  scripts) use the default unless they load the config themselves. Example:
  `configs/example-whitelabel.config.ts`.
- `pnpm brand:check` fails on hard-coded `T3 Code`, `T3 Tools`, `t3.codes`, `pingdotgg/t3code`, a bare
  `t3code`, T3's accent colours, missing icons, empty URLs, unlicensed fonts and theme text below
  WCAG AA, and (S7V-100) on "T3" as a product name in code, T3 mark components, T3's wordmark
  artwork and T3's icon files by hash. Comments are not checked. Allowed and pending paths, each with a reason or owner, are listed
  in `scripts/brand-check.ts`.
- Kept on purpose for upstream merges: package names `@t3tools/*`, the server package `t3`, env vars
  other than `S7VIDEO_HOME`/`S7VIDEO_CONFIG`, `t3code:`/`t3code.` storage keys and trace attributes,
  `t3code/*` lint rule ids, the `t3.json` project file, the `"t3code"` message attribution in the event
  log, and recognisers for upstream `t3code/` branch and MCP tool names.
- Still T3's: the CLI's release-archive and npm names (`t3-<version>-<platform>`, `t3@<version>` for npm), and
  the GNOME extension's caller names, which are static and must be edited for a white-label build.

### User-visible effects

No sign-in screen. No account, Connect, guest link or "publish agent activity" options. Saved Connect-only machines disappear; direct and SSH machines stay. Websites in the in-app browser can no longer use passkeys.

## s7video icons and wordmark (S7V-100)

T3 Code's icons and wordmark are T3 Tools Inc.'s marks, so they are removed from the UI and the app's
icon set; T3 Code stays credited in About, `NOTICE` and the licence files.

| Upstream                                                                                                                                    | s7video                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assets/{prod,nightly,dev}`: T3's Icon Composer projects, exports (`t3-black-*`, `black-*`, `blueprint-*`, `nightly-*`) and `prod/logo.svg` | Removed. s7video's placeholder projects (`mark.svg`, `frame.svg`, dev `stripes.svg`) and exports named `icon-*` in every channel folder. Ours, a trademark, not MIT (`REUSE.toml`, `NOTICE`, `LICENSES/LicenseRef-s7video-Trademark.txt`) |
| `apps/web/public` favicons and touch icon                                                                                                   | Re-exported from the dev icon                                                                                                                                                                                                             |
| `apps/web/src/components/T3Wordmark.tsx`, `T3AppIcon.tsx`                                                                                   | Removed. `AppWordmark` (the product name from the brand config) and `AppIcon` (the channel's touch icon)                                                                                                                                  |
| `SidebarChrome.tsx`, `standalone-page.tsx`, `WelcomeWizard.tsx`                                                                             | `AppWordmark` instead of T3's mark and the word "Code"                                                                                                                                                                                    |
| `V2LifecycleRow.tsx`, `TimelineToolActivityIcon.tsx`, `SourceControlAppAccessNotice.tsx`, `SourceControlAppSignInSettings.tsx`              | `AppIcon` instead of T3's mark or icon                                                                                                                                                                                                    |
| `apps/desktop/resources/dmg/dmg-background-{latest,nightly}.svg`                                                                            | The product name instead of T3's wordmark                                                                                                                                                                                                 |
| `scripts/lib/brand-assets.ts`, `apps/desktop/src/app/DesktopAssets.ts`, `apps/desktop/scripts/electron-launcher.mjs`, `t3.json`             | New icon file names; `DesktopAssets` reads `icons.directory` instead of `assets`                                                                                                                                                          |
| `scripts/export-brand-icons.ts`, `assets/README.md`                                                                                         | Also writes the macOS PNGs: the 824 px rendition centred on a 1024 px canvas with `sips`, because `ictool` has no `macOS pre-Tahoe` preset. No native shadow                                                                              |
| About 45 server, web, desktop and package files with "T3" in messages, tool titles, agent instructions and CLI text                         | The product name from the brand config; contracts (no config access) say "Connect" or "the app". `CodexAuthCallbackPage.ts` shows the product name                                                                                        |
| `packages/shared/src/themePalettes.ts`                                                                                                      | The optional "T3 Chat" palette is labelled "Rose" (id unchanged, so a saved choice still loads)                                                                                                                                           |
| `apps/desktop/src/app/DesktopCliCommand.ts`                                                                                                 | The Windows PATH helper's PowerShell type is `WinEnv.Native` instead of `T3.Env`                                                                                                                                                          |
| `packages/client-runtime/src/errors/transport.ts`                                                                                           | The WebSocket error matcher accepts any server name                                                                                                                                                                                       |
| `orchestrationInstructions.ts`, `ClaudeAdapterV2.ts` (agent instructions), `schedule_task` and its `webhookUrl` field                       | Lines that said "T3 tools" now say "app tools", "a tool" or "Tools", so the system texts stay no longer than upstream's (`agentContextBudget.json`); schedule_task says "remote access is off"                                            |
| `apps/web/src/index.css` stage artwork defaults, `SidebarChrome.tsx`                                                                        | The dev and nightly sidebar artwork is drawn from the theme accent instead of upstream's blues, dark enough for the white wordmark (AA), which gets a soft halo                                                                           |

## Community files and agent rules (S7V-006, S7V-008)

| Upstream                                                      | s7video                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`, `CONTRIBUTING.md` (T3's triage and model policy) | Rewritten for s7video: ticket-first, DCO, Conventional Commits, licence allowlist                                                                                                                                                                                                                                                                                                      |
| `.github/SECURITY.md` (security@ping.gg)                      | Root `SECURITY.md` with private advisories                                                                                                                                                                                                                                                                                                                                             |
| `bug_report.yml`, `pull_request_template.md`                  | `bug.yml`, `feature.yml`, `PULL_REQUEST_TEMPLATE.md`; `via-triage.yml` kept, reworded                                                                                                                                                                                                                                                                                                  |
| `TRIAGE_EXEMPTIONS.td`, `contribution-triage` skill           | Removed: they enforced T3's contribution triage                                                                                                                                                                                                                                                                                                                                        |
| `VOUCHED.td`                                                  | Kept empty: the preview workflow reads it, and T3's list must not get signed s7video previews                                                                                                                                                                                                                                                                                          |
| `AGENTS.md`                                                   | Rewritten. Kept: the three ways to hurt yourself, `vp` and dev-server notes, test rules, how the code works, hit every surface, taste (Effect patterns). Dropped: T3's product pillars, mobile and removed providers, relay and tunnel modes, GitCafe, seeding dev data from `~/.t3`. Added: read order, the per-ticket process, review and sign-off, data safety, gates, when to stop |
| `CLAUDE.md`                                                   | Pointer to `AGENTS.md` only                                                                                                                                                                                                                                                                                                                                                            |
| `.cursor/rules/cursor-cloud.mdc`                              | Kept for now: S7V-003 edits it, and deleting it here would conflict. Remove it after S7V-003 merges (T3's Cursor Cloud VM notes)                                                                                                                                                                                                                                                       |
| `test-t3-app` skill                                           | Renamed `test-app` and reworded; its dev commands pass `--no-seed --home-dir "$PWD/.t3"`                                                                                                                                                                                                                                                                                               |

New: `docs/engineering/` (standards), `docs/changelog/` (per-ticket entries), `docs/planning.md`,
`scripts/planning.ts` (`pnpm tickets`, `ticket:*`, `doc:new`) and `scripts/check-doc-links.ts`
(`pnpm docs:linkcheck`).

`docs/README.md`, upstream's docs index, is edited in place. It has the s7video title and a
contributor section that points to the agent rules, standards and planning. Its provider list
matches the kept providers. The Connect, mobile and relay pages are gone. It links six s7video
`docs/internals/` pages: media import, edit history, timeline, captions, sound and music
(S7V-036), and punch-in zoom (S7V-037).

## Edit projects (S7V-024)

- **Every new named project is an edit project.** `ManagedProjectFolders.createNamedProject` adds `edit.json`, `project.json`, `styles/`, `assets/`, `.s7cache/` and `exports/`. It also adds a whitelist `.gitignore`, and commits those files with T3's starter `README.md` and `assets/icon.svg`. It only adds files: nothing of T3's scaffold is removed. Scratch projects and existing projects are not converted.
- **What is tracked.** The whitelist ignores everything except `edit.json`, `project.json`, `.gitignore`, `styles/`, `README.md` and `assets/icon.svg`. As a result, T3's per-turn checkpoints, turn diffs and turn reverts in an edit project only see those files. Media, cache, exports and anything else an agent writes outside them never show in a diff and are never reverted.
- **Edit undo is separate from turn reverts and needs no git (S7V-051).** Edit undo (`edit.undo`) restores only `edit.json` (and bumps `project.json`) from s7video's own store in `.s7history/` ([edit history](internals/edit-history.md)); T3's turn checkpoints, turn diffs and reverts still use git where it exists. Projects from before S7V-051 kept edit history in `.s7cache/edit-history.json` and refs under `refs/t3/edit/checkpoints/`; those are left in place and only read once for import. It restores the edit, not the library: a clip in the media list now stays there even when the restored edit is from before its import (S7V-059); with no such clip, the saved bytes are written unchanged. Media, track, item and marker ids share one namespace, so a kept clip whose id the restored edit uses for something else refuses that step (`library-conflict`) and history stays where it was; new clip ids are picked against every id in the edit. If a turn revert changes `edit.json`, the edit service records it as a new revision the next time the edit is read or changed.
- **Old versions are cleaned only when the user says yes (S7V-050).** Past 50 saved versions or 200 MB the Editor panel asks, and the video tools' results carry a one-line hint so the agent asks in chat; there is no cleanup tool. "Keep recent" keeps the last 20 versions plus tagged, exported and current ones; "Remove all old versions" keeps the current, tagged and exported versions and starts undo again. Only where git works and the project folder is the repository's top level, it also deletes the pre-S7V-051 `refs/t3/edit/*` refs that `.s7cache/edit-history.json` names, that file, and runs plain `git gc` if a ref was deleted. T3's turn refs are never removed. Both RPCs (`edit.historyClean`, `edit.historyDismiss`) need operate scope ([edit history](internals/edit-history.md#cleanup-s7v-050)).
- **Outside changes are checked (S7V-054).** An `edit.json` written outside the edit service (an agent's shell, a turn revert, `projects.writeFile`) is recorded only if it is valid and names no media file the last accepted edit did not, or is the exact text of an earlier step. Otherwise the last accepted edit is put back from `.s7history/`, the refused file is kept in `.s7history/refused/`, and the read fails with `outside-change-refused`; the Editor panel shows the reason once. ACP agents with video tools get the same "edit only with video_ tools" line as Claude and Codex.

## Git is optional (S7V-052)

On a Mac without Apple's developer tools, `/usr/bin/git` and `/usr/bin/xcrun` are stubs, and
starting either opens the "install command line developer tools" dialog. s7video never starts them.

- **The probe.** `locateSystemGit` (`packages/shared/src/shell.ts`) decides from PATH and the
  developer folders (`$DEVELOPER_DIR`, the `/var/db/xcode_select_link` target, Command Line Tools,
  Xcode) with plain file reads. A PATH git that is not the stub wins. The stub check compares device
  and inode with `/usr/bin/git`, so a symlink to it or `/USR/BIN/git` on case-insensitive APFS
  still counts as the stub. Upstream ran `xcrun --find git` and fell back to plain `git`, which is
  the stub.
- **The gate.** `resolveSpawnCommand("git")` fails with `GitUnavailableError` ("Git is not installed
  on this Mac.") when the probe finds no git, so even a missed feature gate spawns nothing.
  `processRunner`, `GitVcsDriverCore`, the ACP runtime, the external launcher and the provider and
  text-generation spawns map it into their own errors.
- **What hides.** `SystemGit` (`apps/server/src/vcs/SystemGit.ts`) caches the answer. Without git,
  `VcsDriverRegistry` detects no repository, so turn checkpoints, turn diffs, reverts and git status
  report "not a repository". Remote status polling, auto-pull, worktrees, clone, the composer's
  `git check-ignore` and Settings → Source control's `git --version` probe are skipped. Clients read
  `ServerConfig.systemGit`. With `false`, the branch toolbar (including the worktree option), the
  diff panel's git views and the git actions, including "Initialize Git", are not shown.
- **Projects without git.** A new named project gets no `.git`. Editing and undo do not need one
  (S7V-051). With git, its first commit is made as s7video (`BRAND_COMMIT_IDENTITY`, the same as
  checkpoints), never as a name and hostname git guessed.
- **Installing the tools later.** A missing git is looked for again when a project is opened or
  created, on every read of the cached "no", and every 5 seconds. When the answer changes, the
  server sends a new config snapshot, so the git UI appears without a restart.
- **iOS Simulators.** `/usr/bin/xcrun` is a stub as well, so the iOS platform counts as available
  only when the probe finds a real developer folder (`LocalDeviceHost.platformReason`).
- **The agents' own git (S7V-114).** The agent CLIs run git themselves: Claude Code runs
  `git ls-files` in the project folder when it starts, and an agent's shell can run `git` or
  `python3`, which are stubs too. While `SystemGit` finds no git, `AgentDeveloperDir`
  (`apps/server/src/vcs/AgentDeveloperDir.ts`) sets the server's `DEVELOPER_DIR` to the empty
  folder `<data folder>/empty-developer-dir`, so every stub a child starts fails at once with
  "xcrun: error" and no dialog. It is set in the server's own environment because the providers,
  the terminal and the ACP runtime each build theirs from it; it runs before the provider layers.
  Provider instances keep a copy of that environment until their settings change (always with an
  instance's own variables or a managed policy), so these spawns take `DEVELOPER_DIR` from
  `AgentDeveloperDir.forSpawn` each time they start a process: the Claude session
  (`ClaudeAdapterV2.ts`), `makeClaudeEnvironment` (Claude's status and capability probes, and the
  terminal's Claude environment), Claude and Codex text generation, the Codex app-server
  (`CodexAdapterV2.ts`) and Antigravity sessions (`AntigravityDriver.ts`). When the tools appear,
  the next process started gets the user's own value; one already running keeps its environment
  until its session restarts. A value set in an instance's own environment settings is left
  alone. ACP registry agents with their own variables or under a managed policy, and the other
  providers' short status probes, keep their copy until s7video restarts: the ACP registry
  adapter lives in a package that cannot reach the server's service. With the tools installed
  nothing changes, so the assistant's shell keeps git.
  Codex 0.170 looks for git only in fixed folders (Homebrew, the developer folders) and starts
  none without them.
- **Upstream files touched:** `shell.ts`, `processRunner.ts`, `GitVcsDriver.ts`,
  `GitVcsDriverCore.ts`, `VcsDriverRegistry.ts`, `VcsStatusBroadcaster.ts`,
  `serverRuntimeStartup.ts`, `SourceControlDiscovery.ts`, `WorkspaceEntries.ts`,
  `ProjectCloneTracker.ts`, `ws.ts`, `server.ts`, `contracts/src/server.ts`, the error mapping in
  `AcpSessionRuntime.ts`, `externalLauncher.ts`, `CodexAdapterV2.ts`, `CodexProvider.ts` and the two
  text-generation files, and in the web `ChatView.tsx`, `DiffPanel.tsx` and `GitActionsControl.tsx`.
  S7V-114 adds a line or two to `server.ts`, `ClaudeAdapterV2.ts`, `CodexAdapterV2.ts`,
  `ClaudeHome.ts`, `ClaudeTextGeneration.ts`, `CodexTextGeneration.ts` and `AntigravityDriver.ts`.

## HEIC decoding (S7V-014)

T3 Code decodes iPhone HEIC photos with `heic-to`, which bundles libheif and libde265 under
LGPL-3.0-or-later. s7video removes it. The desktop app's `desktop:convert-heic` IPC method decodes
HEIC with macOS ImageIO (`/usr/bin/sips`), and the web app calls it through `convertHeic` on the
desktop bridge for attachments (`apps/web/src/lib/imageCompression.ts`) and previews
(`apps/web/src/components/files/decodeImagePreview.ts`). Electron's `nativeImage` cannot read HEIC.
In a plain browser, HEIC photos ask to be converted to JPEG first. When an upstream merge touches
HEIC code, keep `heic-to` out of every `package.json`.

## Local video helper (S7V-022)

s7video adds a Python helper that T3 Code does not have: `packages/engine`, a `uv` project, run by
`apps/server/src/engine/EngineService.ts` as one long-lived child process that speaks JSON-RPC over
stdio (ADR-004). It is new code, so upstream merges do not touch it; the upstream files it edits are
small additions to `config.ts` (`engineLogsDir`, `engineModelsDir`), `server.ts` (the layer),
`ws.ts`, the RPC contracts and their scope and metric maps (`engine.jobs.subscribe`,
`engine.jobs.cancel`). Development uses the developer's `uv` and FFmpeg (Homebrew's FFmpeg is GPL
and is never bundled). The Mac app ships its own Python and engine (S7V-112, below) and an LGPL
FFmpeg (S7V-016). `pnpm licenses:check` also scans `packages/engine/uv.lock`.

## Bundled engine runtime (S7V-112)

The Mac app carries `Contents/Resources/python` (python-build-standalone CPython 3.12 with the
engine's locked runtime wheels) and `Contents/Resources/engine` (the engine source, schema, fonts
and locks). `scripts/build-engine-runtime.ts` builds both from `packages/engine/runtime/runtime.lock.json`
and `packages/engine/uv.lock`; a `.pth` file in the runtime's `site-packages` puts `engine/src` on
the path. A packaged server runs `python3.12 -I -B -m s7engine` with no uv and searches no install
folder for Python, uv or FFmpeg (`apps/server/src/engine/enginePaths.ts`); dev keeps `uv run`.

- Wheels are picked for the lock's `macosMinimum` (14.0), not the build Mac's macOS: uv on macOS 26
  otherwise takes MLX's `macosx_26_0` wheel, which needs macOS 26.2. The build fails if any Mach-O in
  the runtime, or later in the whole `.app`, needs a newer macOS, or links anything outside the app,
  `/usr/lib` and `/System`. `mac.minimumSystemVersion` comes from the same lock, so an older Mac gets
  macOS's own "needs a newer version of macOS" message.
- `.pyc` files are compiled at build time as `unchecked-hash`, so the read-only bundle never
  recompiles and `-B` stops any write into it.
- Upstream files with small edits: `scripts/build-desktop-artifact.ts` (the `engine-runtime`
  staging, `MAC_EXTRA_RESOURCES`, `mac.minimumSystemVersion`, the packaged-app check) and
  `apps/desktop/src/backend/DesktopBackendConfiguration.ts` (`S7VIDEO_PACKAGED`, `S7VIDEO_PYTHON`
  and `S7VIDEO_ENGINE_DIR` when packaged).

## LGPL FFmpeg helper (S7V-016)

Packaged Mac builds ship their own FFmpeg in `Contents/Resources/ffmpeg/`: `bin/ffmpeg`,
`bin/ffprobe`, `lib/*.dylib`, `LICENSES/`, `SOURCES.md`, and `sources/` with the exact source
tarballs, FFmpeg's signature, `SHA256SUMS` and the recipe, which runs from a copy of that folder.
The LGPL is met by running FFmpeg as separate programs with dynamically linked libraries and
shipping those exact sources inside the app (about 39 MB); there is no setting to choose another
FFmpeg (PO, 2026-11-18).

- `packages/engine/ffmpeg/build.sh` builds it from the pinned sources in `versions.lock`: FFmpeg
  (LGPL-2.1-or-later, VideoToolbox, AudioToolbox), libass with CoreText fonts and no fontconfig,
  FreeType, FriBidi, HarfBuzz, zimg, and dav1d (FFmpeg's own AV1 decoder needs hardware M1 and M2
  Macs lack). It needs only Xcode tools and uv; meson, ninja, pkgconf and PGPy come from
  `build-tools.txt`, pinned by sha256. FFmpeg's tarball must be signed by the primary key of the
  release key kept in `keys/` (pinned by sha256). It installs under the fixed prefix
  `/s7video-ffmpeg` through `DESTDIR`, so no folder of the build Mac is built in, and builds one
  at a time per cache, under the same `mkdir` lock protocol as `scripts/lib/cache-lock.ts`.
  `--sources-archive FILE.tar.gz` writes `sources/`, `SOURCES.md` and `LICENSES/` as one archive;
  publishing it beside the DMG is S7V-011's.
- `check.sh` checks a built or packaged helper: links, rpaths, minimum macOS, signatures, no
  build-Mac paths in any file, licence texts, sources and features. The DMG build runs it on the
  staged copy and on each packaged app's `Resources/ffmpeg`.
- The upstream files changed: `scripts/build-desktop-artifact.ts` (`stageFfmpegHelper`, which runs
  `scripts/build-ffmpeg-helper.ts` under the cache lock into `engine-runtime/ffmpeg`, the `ffmpeg`
  extra resource beside S7V-112's, and the check in `checkMacBundledEngine`) and
  `apps/desktop/src/backend/DesktopBackendConfiguration.ts` (`S7VIDEO_PACKAGED`, `S7VIDEO_FFMPEG`,
  `S7VIDEO_FFPROBE`). With `S7VIDEO_PACKAGED=1` the server's `resolveEngineTools` takes FFmpeg and
  ffprobe only from those variables, never from Homebrew or other install folders, and a missing
  one tells the user to reinstall the app.
- `pnpm licenses:check` checks `versions.lock` (LGPL only for dynamically linked helper libraries,
  WTFPL only for zimg, build tools matching `build-tools.txt`) and, when this recipe's helper is
  built, its `ffmpeg -buildconf`.

## Video agent tools (S7V-023)

The `video` toolkit is new code in `apps/server/src/mcp/toolkits/video/` and
`apps/server/src/mcp/VideoProjectScope.ts`. These upstream files have small edits:

- `mcp/McpHttpServer.ts` adds `registerVideoFrame`, adds `layerVideoToolkit`, and adds it to `layerTools`.
- `mcp/McpInvocationContext.ts` adds the `video` capability and its `hiddenWithoutVideo` visibility check.
- `orchestration-v2/ProviderSessionManager.ts` grants `video` when the thread's project folder has `edit.json` and `project.json`.
- `orchestration-v2/Adapters/CodexAdapterV2.ts` and `provider/CodexProvider.ts` show a plain update message when Codex is below 0.159 in a video project.
- `provider/agentContextBudget.json` and `provider/AgentContextBudget.test.ts` have the new tool-list size and mocks.
- `orchestration-v2/runtimeLayer.ts` provides `ProjectService` around the whole production runtime.

**Behaviour change from `runtimeLayer.ts`.** The session manager reads `ProjectService` as an
optional service. Memoized layers keep the context of their first build, and resource cleanup built
the session manager first, without `ProjectService`. So upstream never found the thread's project
there. If any per-project browser or device access override existed, access fell back to
"withheld". Those overrides are now honoured.

`runtimeLayer.production.test.ts` guards the wiring. If upstream fixes the wiring itself, drop our line and
keep the test.

## Video edit instructions (S7V-041)

Threads with the `video` capability get one more instruction line: change, undo and redo the edit
only with the `video_` tools, never with git or a shell. A git restore of `edit.json` skips the
undo history. These upstream files have small, additive edits:

- `packages/provider-core/src/server/orchestrationInstructions.ts` adds
  `T3_CODE_VIDEO_EDIT_INSTRUCTIONS` and its `_WITH_TOOL_SEARCH` variant for Claude.
- `orchestration-v2/Adapters/ClaudeAdapterV2.ts` takes `videoToolsAvailable`, appends the line to
  the system prompt, and adds it to the `SubagentStart` hook for native subagents. The hook now
  carries the device text, the video line, or both, and is registered when either applies.
- `orchestration-v2/Adapters/CodexAdapterV2.ts` and `provider/CodexDeveloperInstructions.ts` add it
  to `t3_code_tools` through an optional `video` flag.
- `provider/AgentContextBudget.test.ts` and `agentContextBudget.json` measure the video-on context
  as `claudeSystemAppendVideoBytes` and `codexAdditionalContextVideoBytes`.

- ACP agents (S7V-054): `T3AcpInstructionState` gains `hasVideoTools`, and
  `t3AcpPromptWithInstructions` adds the line to the first prompt and again when the capability
  changes; `packages/provider-acp/src/server/adapter.ts` sets it from the session's `video`
  capability. ACP prompt text is not measured in `agentContextBudget.json`; the line adds 172 bytes
  to a video session's first prompt.

## Video projects list only video tools (S7V-072)

A thread in a video project is offered only the video toolkit; every other caller (code threads,
OAuth clients, linked environments, delegated children outside video projects) keeps exactly what
upstream offers. **This hides tools per project kind. It removes no T3 code**: every upstream toolkit
is still registered, and the removal rule (planning `tickets/README.md` §10) does not apply. These
upstream files have small edits:

- `mcp/McpHttpServer.ts`: `withVideoProjectVisibility` wraps `addTool` in `toolkitRegistration` and
  `imageToolRegistration`, so every toolkit in `layerTools` is covered. A tool outside
  `VIDEO_PROJECT_TOOL_NAMES` gets `hiddenInVideoProjects` on top of its own `EnabledWhen`, so a new
  upstream toolkit is hidden in video projects by default. The library already refuses a call to a
  hidden tool before its handler runs ("Tool 'x' not found"); `explainHiddenTools` in the auth
  middleware rewrites that message, for video sessions only, to "That isn't available in a video
  project."
- `mcp/McpInvocationContext.ts`: the `hiddenInVideoProjects` predicate and the refusal message.
- `mcp/toolkits/video/tools.ts`: `VIDEO_PROJECT_TOOL_NAMES`, derived from the video toolkits.
- `edit/EditProjectLayout.ts`: `isVideoProjectFolder` also needs `project.json` to say
  `"format": "edit-project"`, so a code repo with another tool's `project.json` (Nx) keeps its
  coding tools. `orchestration-v2/ProviderSessionManager.ts` and `skills/BuiltInSkills.ts` use it.
- `orchestration-v2/Adapters/ClaudeAdapterV2.ts`: a video thread's system append is the runtime text
  and the video line only (no orchestration, background-wait or device text), and Claude Code runs
  with `ENABLE_TOOL_SEARCH=true` unless the user's own setting turns tool search off
  (`videoToolSearchOverride`). `resolveToolSearchOverride` became `resolveToolSearchSetting`, which
  returns the raw value; non-video threads resolve it exactly as before.
- `orchestration-v2/Adapters/CodexAdapterV2.ts`: video threads get no `t3-code-direct` server, since
  its only tool, `t3_thread_wait`, is hidden.
- `provider/CodexDeveloperInstructions.ts`: video threads get no orchestration sections and no
  browser or device text.
- `packages/provider-core/src/server/orchestrationInstructions.ts`: the Claude video line says how to
  load every video tool with one ToolSearch query.
- `provider/AgentContextBudget.test.ts` and `agentContextBudget.json`: `mcpToolListVideoJsonBytes`,
  the video-project tool list, measured by evaluating each tool's `EnabledWhen` under a video-thread
  scope. The handler mocks moved to `mcp/McpTools.testkit.ts`.
- `evals/mcp-tool-use/run.ts`: `visibleT3Tools({ video: true })` offers only
  `VIDEO_PROJECT_TOOL_NAMES`, and the context report prints a second line for a video project's
  thread, so the eval measures what that thread is really offered.
- `evals/mcp-tool-use/README.md`: the "Video cases (s7video)" section describes the video eval
  cases: the `video-export-*` cases (S7V-061), `VID-01` to `VID-03` (S7V-072; `VID-03` rewritten by
  S7V-096: the shell stays, but never edits the video), `VID-14` (S7V-096), `VID-04` to
  `VID-06` for restoring and comparing versions from chat (S7V-070), and `VID-07` to `VID-09` for
  captions shaped in the chat (S7V-099).

The ACP first-prompt text (`t3AcpPromptWithInstructions`) still carries the orchestration text; ACP
gets the filtered list from the server.

## Built-in skills (S7V-048)

`apps/server/skills/` is a Claude plugin folder (`.claude-plugin/plugin.json`, plugin name `video`)
whose `skills/` subfolder holds one folder per skill, so both agents read the same files.
`apps/server/src/skills/BuiltInSkills.ts` finds it by absolute path: `S7VIDEO_SKILLS_DIR` (set by the
desktop app to `Resources/skills`), then the source tree, then a bundled server; never a folder in an
asar archive. The skills only reach threads with the `video` capability, the same gate as the video
tools. These upstream files have small edits:

- `provider/Drivers/ClaudeSkills.ts`: `discoverClaudeSkills` takes app plugin folders and lists their skills with scope `system`.
- `orchestration-v2/Adapters/ClaudeAdapterV2.ts`: `makeClaudeQueryOptions` takes `pluginDirs` (SDK `plugins`, `skipMcpDiscovery`); video threads pass the folder, and skill dispatch sees its skills.
- `provider/ClaudeProvider.ts`: the per-folder snapshot lists the skills in edit projects (the `/` menu).
- `orchestration-v2/Adapters/CodexAdapterV2.ts`: video threads call `skills/extraRoots/set` after `initialize`. The roots live in that app-server process only; Codex's own home and config are untouched.
- `provider/CodexProvider.ts` (`probeCodexSkillsForCwd`), `Drivers/CodexDriver.ts`, `Drivers/CodexManagedProvider.ts`: the same call before `skills/list` in edit projects.
- `scripts/build-desktop-artifact.ts` stages the folder and ships it as the `skills` extra resource, outside `app.asar`; `apps/desktop/src/backend/DesktopBackendConfiguration.ts` sets `S7VIDEO_SKILLS_DIR` when packaged.
- `provider/agentContextBudget.json` gains `builtInSkillListingBytes`, the per-session cost of listing the skills.
- `provider/ClaudeCapabilitiesProbe.test.ts` checks the skills an edit project lists; S7V-036 adds `add-sound-and-music`, S7V-037 `caption-style` and `punch-in-zoom`.
- `apps/web/src/components/chat/useComposerMenuItems.ts` and `ComposerCommandMenu.tsx`: a `/` menu skill row with a `displayName` (built-in skills read it from `agents/openai.yaml`) shows that name instead of `/skill:<name>`. Skills without one keep the upstream label; search is unchanged.

## Media import (S7V-025)

Clips enter a project only through `apps/server/src/media/MediaLibraryService.ts` (new code). These
upstream files have small, additive edits:

- `assets/AssetAccess.ts` and `contracts/assets.ts` add a `project-media` resource and its
  `project-media-exact` claim. A token is issued only for media recorded in the project's
  `edit.json`, and every request re-checks that the record still points at the same file.
- `contracts/clientRpcPermissions.ts` and `auth/RpcAuthorization.ts` add the `media.*` methods:
  readers list and follow the library; import, import plan and relink need operate **and**
  filesystem read, because they read any file on the machine. `edit.apply` refuses `putMedia`, so
  an operate-only client cannot record a path that the asset route would then serve (S7V-066).
- Desktop IPC adds `pickMediaFiles` (`ipc/channels.ts`, `ipc/methods/window.ts`,
  `ipc/DesktopIpcHandlers.ts`, `preload.ts`, `contracts/ipc.ts`): a native picker for video and
  audio that returns paths for the server to import, since a browser file has no path.
- `components/chat/ChatComposer.tsx` sends dropped video and audio to the import
  (`useChatMediaImport.ts`) and opens the Editor; other files stay chat attachments as upstream.
- `client-runtime/package.json` exports `./state/media`.

## Libraries (S7V-150)

Libraries live in `apps/server/src/library/` (new code) and are linked from a video project's
`project.json`. These upstream files have small, additive edits:

- `mcp/McpInvocationContext.ts`: a `library` capability, an optional `libraryId` on the scope and
  the `hiddenWithoutLibrary` predicate that hides `video_library_list` and `video_library_use`.
- `mcp/McpSessionRegistry.ts`: `issue` copies the request's `libraryId` into the scope.
- `orchestration-v2/ProviderSessionManager.ts`: when a session opens, a video project whose
  library exists also gets the `library` capability and the pinned `libraryId`; the credential is
  reissued when the pin differs. Tools are fixed per chat (PO, 2026-12-18).
- `orchestration-v2/CheckpointService.ts`: `restore` runs inside `keepingLibraryLink`, so going
  back to an earlier turn keeps the project's current library link.
- `contracts/rpc.ts`, `contracts/clientRpcPermissions.ts`, `auth/RpcAuthorization.ts` and
  `observability/RpcInstrumentation.ts`: the `library.*` methods. Readers list and look; changes
  need operate; `addFiles` and `relink` also need filesystem read, like the media import.
- `ws.ts` and `server.ts`: thin handlers and the `LibraryService` layer.

## Libraries page (S7V-151)

The page is new code (`apps/web/src/components/libraries/`, `routes/libraries.*.tsx`,
`state/libraries.ts`, `client-runtime/src/state/libraries.ts`). These upstream files have small,
additive edits:

- `contracts/assets.ts` adds the `library-item` asset resource; `assets/AssetAccess.ts` serves it
  like `media-file-exact` (pinned to the file's inode) from the path `LibraryService.locate`
  resolved inside the library, and `ws.ts` resolves it before issuing the URL. Library music and
  logos load through the same signed route as media.
- `contracts/rpc.ts`, `contracts/clientRpcPermissions.ts` and `observability/RpcInstrumentation.ts`:
  `library.setColour`, `library.renameItem` and `library.locate` (operate).
- `client-runtime/src/state/runtime.ts` adds `createEnvironmentRpcStreamCommand`, the streaming
  twin of `createEnvironmentRpcCommand` (for `library.addFiles` progress), and `rpc/client.ts`
  lists `library.addFiles` as a stream command.
- Desktop IPC adds `pickLibraryFiles` (`ipc/channels.ts`, `ipc/methods/window.ts`,
  `ipc/DesktopIpcHandlers.ts`, `preload.ts`, `contracts/ipc.ts`), an open panel for files and
  folders of any kind; `electron/ElectronDialog.ts` takes an optional `folders`.

## Editor sidebar and project colours (S7V-148)

The editor's sidebar and chat header are new code (`apps/web/src/components/sidebar/EditorSidebar*`,
`chat/EditorChatBreadcrumb.tsx`, `chat/editorChatMenu.logic.ts`, `ProjectSwatch.tsx`,
`editorShell.ts`). They show when the brand's `features.editorShell` is on and the Developer setting
(`showDeveloperSettings`) is off; otherwise T3 Code's `Sidebar.tsx`, header and words are unchanged,
and `Sidebar.tsx` is not edited. These upstream files have small edits:

- `AppSidebarLayout.tsx` picks the sidebar; `ChatHeader.tsx` adds the breadcrumb lead, the New chat
  button and the breadcrumb's container class in the editor shell.
- `useThreadActionMenu.ts` and `useThreadActions.ts` use chat words, and the editor's chat menu,
  in the editor shell.
- `ui/sidebar.tsx` adds the `nav` variant of `SidebarMenuButton`.
- `themePalette.ts` writes the `--project-1..8` variables; `contracts/settings.ts` adds
  `showDeveloperSettings`.
- `contracts/project.ts` and `contracts/orchestrationProject.ts` add an optional `colour` (a palette
  slot, 1..8) to the project and its shell. `orchestration-v2/ProjectStore.ts` reads and writes
  the `colour` column and gives a new project the least-used slot; `project/ProjectService.ts`
  passes it on. T3 Code later adds `has_custom_title` to the same statements, so expect a conflict.
- `persistence/Sqlite.ts` runs s7video's own migrations after T3 Code's (below).

### s7video's database migrations (ADR-010)

s7video's migrations live in `apps/server/src/persistence/s7videoMigrations/`, listed in
`s7videoMigrations.ts`, numbered from 1 and recorded in their own table, `s7video_sql_migrations`.
They run after T3 Code's whole list on every start, so T3 Code's `Migrations.ts` stays exactly as
upstream ships it. To add one, add `s7videoMigrations/NNN_Name.ts` and its entry with the next id.
Guard any change to T3 Code's tables (`PRAGMA table_info` before `ADD COLUMN`), and check for any
later T3 migration yours depends on, since T3's always run first. Migration 1 adds
`projection_projects.colour`.

## Projects page and New video project (S7V-149)

The Projects page, the project page and the New video project dialog are new code
(`apps/web/src/components/projects/`, `components/libraries/LibraryPicker.tsx`,
`state/videoProjects.ts`, `apps/server/src/project/VideoProjectService.ts`). They show in the editor
shell; with the Developer setting on, T3 Code's routes and add-project flow are unchanged. These
upstream files have small edits:

- `routes/_chat.index.tsx` shows the Projects page as the start page, and
  `routes/projects.$projectKey.tsx` shows a video project's page instead of the redirect to
  Settings (kept for code projects). `routes/__root.tsx` mounts the dialog.
- `commandPaletteBus.ts` and `CommandPalette.tsx`: a request to add a project opens the dialog, and
  the root list's New project is New video project, with no folder or Git sources.
- `NoProjectsHero.tsx` says New video project in the editor shell.
- `assets/AssetAccess.ts` adds the `project-poster` claim for a project's `.s7cache/posters/`.
- `contracts/rpc.ts`, `contracts/clientRpcPermissions.ts`, `auth/RpcAuthorization.ts`,
  `observability/RpcInstrumentation.ts`, `ws.ts` and `server.ts`: the `project.summaries`, `project.poster`, `project.createVideo` and `project.setDescription` methods and
  the `VideoProjectService` layer. Listing and posters need read; creating needs operate.
- `apps/web/test/fakeEnvironment.ts` takes extra RPC handlers, a server config change and a way to
  emit shell events, for the projects browser tests.

## Editing words in video projects and the editor's Settings (S7V-103)

The video work log (`apps/web/src/editor/videoWorkLog.ts`, `useVideoWorkLog.ts`,
`versionRequest.ts`, `components/editor/VersionMarkButton.tsx`), the editor's Settings
(`components/settings/editorSettings.ts`, `EditorSettingsPanels.tsx`, the `editing`,
`speech-model` and `folders` routes) and `@t3tools/shared/videoThreadTitle` are new code. In a code
project, or with the brand's `features.editorShell` off, T3 Code's words and Settings are unchanged.
These upstream files have small edits:

- `chat/MessagesTimeline.logic.ts` titles a turn and words its work groups from the video work log
  when one is passed; `MessagesTimeline.tsx`, `timelineRowContext.ts`, `ThreadTimeline.tsx` and
  `ChatView.tsx` pass it down. `TimelineAssistantRows.tsx` drops the changed-files line with it.
- `MessagesTimeline.tsx` keeps a turn's title on one line, whole in a tooltip when cut.
- `chat/useComposerSend.ts` seeds a video project's title without attachment names and skips the
  GitHub star prompt there. `orchestration-v2/ThreadTitleRegenerationService.ts` does the same for
  generated titles, and now needs `FileSystem`.
- `settings/SettingsSidebarNav.tsx` renders its tree from a group list and adds the editor nav;
  `settingsSearch.ts` adds the editor's paths, labels and `editorOnly` search rows;
  `useAvailableSettingsSearchItems.ts` filters by the Developer switch; `NotificationSettings.tsx`
  takes optional wording; `AppearanceSettingsPanel.tsx` and `ProviderSettingsPanel.tsx` hide rows
  for programmers in the editor shell; `routes/_chat.settings.tsx` opens Editing by default;
  `SettingsScopeSentence.tsx` lists the editor's pages as this device's and drops the scope line
  on its quiet pages. `ProviderInstanceCard.tsx` hides Runtime, Environment, session management
  and Models in the editor shell; `ArchivedThreadsPanel.tsx` says "chats" there.
- `scripts/dev-replay-agent.ts` runs `tool_call` frames marked `t3DevReplayLiveCall` through the
  session's `t3-code` MCP server (`acp-mcp-call`), for the `video-showcase` scenario.

## Editor controls and keyboard reach (S7V-104)

The Editor's own files are s7video code. These upstream files have small edits:

- `ui/panel-tab-close-button.tsx` takes a `size` (`roomy` is a 32 px target);
  `RightPanelTabs.tsx` uses it, with 32 px tabs, in the editor shell.
- `chat/QueuedRunsControl.tsx`: Send now is an icon button named "Send now", like Edit beside it; the row's
  icon buttons are 28 px, Send now's tooltip is plain words, and Edit says "chat box", not "composer".
- `shared/thirdPartyLicenses.ts` labels the `assets` bundle "Sounds and images", so "Assets" is
  not a word in the app.

## Editor panel (S7V-029, S7V-030)

The Editor is one more right-panel kind, `editor`, keyed by project. The panel itself is new code
in `apps/web/src/components/editor/` and `apps/web/src/editor/`. These upstream files have small edits:

- `rightPanelStore.ts` adds the kind and `openEditor`, keeps a stored editor surface only when it
  names a project, and bumps the storage version from 14 to 15.
- `RightPanelTabs.tsx`, `chat/RightPanelSurfaceContent.tsx`, `chat/useRightPanelActions.ts`,
  `ChatView.tsx`, `closedViewStore.ts` and `reopenClosedView.ts` add its menu entry (shortcut E,
  only when the thread has a project), its lazy-loaded content, and reopen support.
- `chat/TimelineWorkEntryRow.tsx` shows an "Open in Editor" button on `video_` tool rows.
- `ChatView.tsx` calls `useOpenEditorOnModelsMissing`, which opens the Editor when a `video_` tool
  answers that the speech model is missing, so its download prompt is in view (S7V-067).
- `onboarding/WelcomeWizard.tsx` (the agents step) and `settings/ProviderSettingsPanel.tsx` (through `SpeechModelSettings`) render
  `SpeechModelSetup`, the speech model download beside the agents (S7V-067).
- `client-runtime/src/rpc/client.ts` adds `media.subscribe`, `edit.subscribe` and
  `engine.jobs.subscribe` to the subscriptions that resubscribe after a reconnect.
- `apps/web/vite.config.ts` and `apps/web/tsconfig.json` add the `golden` browser project, which
  plays cached test clips in the real player (`pnpm test:golden`).
- `themePalette.ts` exports `--track-overlay` with the other `--track-*` tokens, for the
  timeline's overlay track (S7V-033).

The Editor is the main view of a video project (S7V-076). These upstream files have small edits:

- `rightPanelStore.ts` adds `openEditorByDefault` and the persisted `editorOpenedByDefault` marker,
  and `openProactive` takes a `keepEditor` flag: in a video project a proactive panel never takes
  the active tab from the Editor.
- `ChatView.tsx` calls `useVideoProjectLayout` and passes the Editor's default width: 60%, or 65%
  in a window under 1280 px (`useVideoProjectEditorWidthFraction`, S7V-105).
- `hooks/useProactivePanels.ts` passes whether the thread's project is a video project.
- `ChatMarkdown.tsx` and `chat/ChatMarkdownMedia.tsx` send a link to a clip in Media to the
  Editor's player (`openMediaLinkInEditor`) before opening the file viewer.
- `chat/ChatRightPanel.tsx` and `hooks/usePreviewPanelInlineSize.ts` add `defaultWidthFraction`. The
  share follows the row once it settles, so the Editor widens when the sidebar folds away (S7V-105).
- `ChatMarkdown.browser.test.tsx` adds one case (S7V-099): the agent's caption looks reply, a
  markdown image per look of its preview's path in the project, draws each through the host image
  route. Its paths use the preview layout the agent really writes,
  `captions/previews/<32 hex>/preview-<16 hex>.png` (S7V-109). `ChatMarkdown.tsx` itself is
  unchanged.

A new video project's first minutes (S7V-105) touch these upstream files:

- `server.ts` adds the `SentMediaImport` layer, which imports video and audio sent in a video
  project's chat into Media at send. `ws.ts` adds the `media.retryAttachment` handler, and
  `RpcInstrumentation.ts` names it.
- `chat/TimelineUserMessageRow.tsx` puts `SentMediaStatus` (adding, in Media, or failed with Try
  again) under each sent video or audio attachment.
- `chat/DraftHeroHeadline.tsx` shows `VideoDraftHero` (the heading and example requests) on a video
  project's draft, without T3's project picker line. `chat/MessagesTimeline.tsx` takes an
  `emptyState`, so `ChatView.tsx` shows it in the empty first chat New video project opens (S7V-149).
- `AppSidebarLayout.tsx` mounts `FoldSidebarInSmallWindow`. Under 1280 px with the Editor open, it
  folds the sidebar away and keeps a separate choice for small windows.
- `ChatView.tsx`: in video projects the chat list fades out above the composer and the "Scroll to
  end" pill. The pill is rendered after the list rather than inside it, in the same positioned
  parent, so it isn't faded and doesn't move in code projects.

## Video projects hide the coding UI (S7V-102)

A video project keeps every coding feature; it only stops showing them around the chat. Each
control is gated by project kind (`useIsVideoProject`), so a code project, and the Developer
setting's T3 sidebar, look exactly as before. Git still runs underneath for checkpoints, versions
and undo. Notes is new code in `apps/web/src/components/notes/` and
`apps/web/src/components/videoProjectSurfaces.ts`; the new-project notes file
(`ManagedProjectFolders.ts`) is plain text.

### Kept, with reasons

| Item                                                                                                             | Where it is gated                                                                                      | Why it is kept                                                                      |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| The thread details card and its toggle (git block, "Open in" editor picker, project scripts, run context, usage) | `ChatView.tsx` renders neither in a video project; `ThreadDetailsPanel.tsx` is unchanged               | Code projects use them; a video project's history is its versions.                  |
| Workspace, branch and checkout chips, the "Full access" chip                                                     | `ChatView.tsx` (`showCodingContextStrip`, `permissionsShownInStrip`)                                   | Same. Access still applies; the agent still asks before risky commands.             |
| Terminal drawer toggle                                                                                           | `ChatView.tsx` (`showTerminalControl`)                                                                 | The terminal opens from "More tools" and its shortcut still works (PO, 2026-11-18). |
| Terminal, Files, Diff, Browser, pull requests, Device, Side chat in the add menu and empty panel                 | `RightPanelTabs.tsx` folds them under "More tools" (`splitVideoProjectSurfaces`)                       | One click away, keys unchanged. Editor and Notes come first.                        |
| Sidebar branch label, its tooltip row and the branch-mismatch badge                                              | `sidebar/SidebarThreadRow.tsx`                                                                         | The thread still has its branch; the row just doesn't show it.                      |
| Provider status text                                                                                             | `chat/ProviderStatusBanner.tsx` shows one plain line with a Settings button                            | Code projects keep the provider's own words.                                        |
| Composer placeholder and `/` menu order                                                                          | `composerPlaceholder.ts`, `chat/ChatComposer.tsx`, `chat/useComposerMenuItems.ts` (`videoSkillsFirst`) | Every command stays; video skills are listed first.                                 |

## Edit, export and transcription wiring (S7V-024 to S7V-028, S7V-046)

The services are new code (`edit/`, `export/`, `transcript/`, `engine/`). The upstream files only
wire them in:

- `server.ts` builds the edit, media, silence-cut, caption, sound (S7V-036), clip placement
  (S7V-093), zoom (S7V-037), export, transcript and engine layers above the core runtime, so WebSocket handlers, agent tools and the asset route
  share one instance of each.
- `ws.ts` adds thin handlers for `edit.*`, `media.*`, `export.*` (including S7V-040's
  `export.interchange`, "Export for editors"), `transcript.get` and `transcribe.*`.
- `observability/RpcInstrumentation.ts` gives these methods the `engine`, `edit` and `media`
  metric groups; `auth/RpcAuthorization.ts` and `contracts/clientRpcPermissions.ts` give reads
  read scope and changes operate scope. S7V-040 adds `export.interchange` to the `engine` group and
  to operate scope, with one assertion in `auth/RpcAuthorization.test.ts`.
- `packages/contracts/src/rpc.ts` (the sprint's RPC definitions and `WS_METHODS` entries) and
  `packages/contracts/src/index.ts` (re-exports of the new contract modules) are the biggest
  upstream-file changes, and the likeliest merge-conflict spots in an upstream merge.

## Edit versions (S7V-069)

Numbered versions of the edit live in `.s7history/log.json` ([edit history](internals/edit-history.md#versions-s7v-069)).
The Versions tab (`components/editor/VersionsTab.tsx`) is new code. Upstream files get the same
small wiring as the other `edit.*` methods: `edit.versions`, `edit.versionGet`, `edit.versionTag`,
`edit.versionRestore` and `edit.versionDelete` in `contracts/rpc.ts`, `ws.ts`,
`observability/RpcInstrumentation.ts`, `auth/RpcAuthorization.ts` (reads: read scope) and
`contracts/clientRpcPermissions.ts` (tag, restore, delete: operate scope). No agent tools change.
`RpcInstrumentation.ts` also puts `edit.historyClean` and `edit.historyDismiss` (S7V-050) in the
`edit` group. The caption stills (S7V-075) get the same wiring: `captions.stills` in
`contracts/rpc.ts`, a thin handler in `ws.ts`, read scope in `auth/RpcAuthorization.ts` and the
`engine` group in `observability/RpcInstrumentation.ts`; `edit.frameStill` (S7V-082, the picture of
one frame as the export draws it) is wired the same way, and `ws.test.ts` mocks its service. The
caption looks (S7V-037) added
`captions.presets` and `captions.setStyle` the same way for the Editor's look strip; S7V-099
removed the strip (captions are shaped in the chat) and took both methods back out of those five
files. `ws.test.ts` still mocks the caption track service the server layer builds.

## Edit control files are write-protected (S7V-077)

Upstream's `projects.writeFile` writes any file in a known workspace. In a video project, it now
refuses `edit.json` and `project.json` at the project's root and anything under `.s7history/`, so
only the edit service changes them and S7V-054's outside-edit guard can trust the history. The check
sits next to the `.git` refusal in `resolveWriteTarget` and works the same way: case-folded, and on
both the real and the named path, so a link to one of these files is refused too. Upstream files
with small, additive edits:

- `apps/server/src/workspace/WorkspaceFileSystem.ts`: the check and `WorkspaceProtectedFileError`.
- `packages/contracts/src/project.ts`: a `protected_file` failure.
- `apps/server/src/ws.ts`: `projectFileFailureContext` maps the error to `protected_file` with the
  plain message.
- `apps/web/src/components/files/fileSaveSessions.ts`: a refused save shows that message in a toast.
- `apps/server/src/workspace/WorkspaceFileSystem.test.ts`, `apps/server/src/ws.test.ts` and
  `apps/web/src/components/files/fileSaveSessions.test.ts`: tests for the refusal, its
  `protected_file` failure and its message.

**Out of reach of this check:** the `vcs.*` RPCs (a git checkout or pull can rewrite `edit.json`)
and `terminal.write` (a shell can write any file), as well as the agent's own file tools. They are
not path-checked writes, and `.s7history/` is git-ignored, so they cannot be guarded by path. S7V-054
already treats an `edit.json` change made through them as an outside edit.

## Review comments (S7V-081)

Comments live in each project's `.s7comments/` folder, outside the edit and its versions
([review comments](internals/comments.md)). `projects.writeFile` refuses any path with a
`.s7comments` segment, in the same check as `.s7history` above. Upstream files with small, additive
edits:

- `packages/contracts/src/rpc.ts`, `index.ts` and `clientRpcPermissions.ts`: the `comments.*` methods
  and the operate scope for the six that write.
- `packages/client-runtime/src/rpc/client.ts`: `comments.subscribe` is a subscription tag.
- `apps/server/src/ws.ts`, `server.ts`, `auth/RpcAuthorization.ts` and
  `observability/RpcInstrumentation.ts`: handlers, the service layer, read scope for list and
  subscribe, and the `comments` trace label.
- `apps/server/src/workspace/WorkspaceFileSystem.ts`: the `.s7comments` refusal.
- `apps/server/src/ws.test.ts`, `auth/RpcAuthorization.test.ts` and
  `workspace/WorkspaceFileSystem.test.ts`: the service mock and tests for the scopes and the refusal.

### The comment tool in the Editor (S7V-083)

The Comment button, comment mode, the ruler's pins and the Comments tab are new code in
`apps/web/src/components/editor/` and `apps/web/src/editor/`. A comment's picture arrives with
`comments.create` (`stillPng`) and is read back with the new `comments.still`. Upstream files with
small, additive edits:

- `packages/contracts/src/rpc.ts`: the `comments.still` method.
- `apps/server/src/ws.ts`, `auth/RpcAuthorization.ts` and `observability/RpcInstrumentation.ts`:
  its handler, read scope and trace label. `auth/RpcAuthorization.test.ts` lists it with the
  methods a reader may call.
- `apps/web/src/components/CommandPalette.tsx`: "Add comment at playhead", offered while the
  Editor on screen can take a comment (`editor/commentCommand.ts`).
- `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`: the Editor panel gets its chat's
  `threadRef`, so comment mode can widen the panel for a wide picture and give the room back.
- `apps/web/src/components/chat/useChatShortcuts.browser.test.tsx`: the S7V-101 test now presses
  C as well as S.
- `apps/web/src/components/CommandPalette.browser.test.tsx`: one test for the palette entry.
- `packages/contracts/src/ipc.ts`, `apps/web/src/confirmDialog.ts` and
  `apps/web/src/components/ConfirmDialogHost.tsx`: `ConfirmDialogOptions.confirmLabel`, so the
  themed dialog's button can say "Delete" instead of "Confirm". Without it the button is as before.

### Comments in the chat box (S7V-084)

Each new comment is tagged in its chat's box and goes to the assistant with the next message
([how](internals/comments.md#in-the-chat)). The new code is in `apps/web/src/editor/commentChips.ts`,
`commentChipSend.ts`, `commentPicture.ts`, `commentStill.ts`,
`apps/web/src/components/editor/VideoCommentChip.tsx`, `apps/web/src/lib/extraContexts.ts`,
`packages/shared/src/videoCommentContext.ts` and `apps/server/src/comments/SentComments.ts` and
`SentCommentsReactor.ts`.

A composer draft gets one generic, optional field, `extraContexts`: finished context records that
the composer carries as they are through send, restore, the stash, undo and the queued-message
edit. `video-comment` is the first kind in it. A later s7video kind needs its record in the
contracts, its text in the shared formatter and its chip, and no further edit to the composer
files below. Every upstream file this card changed, each with a small, additive edit:

- `packages/contracts/src/composerContext.ts`: the `video-comment` kind and
  `VideoCommentContextRecord`. `composerContext.test.ts`: its fixture and four tests.
  `ChatView.logic.test.ts` and `timelineMinimapItems.test.ts` each gained one test.
- `packages/shared/src/composerContextReferences.ts`: one `case` that calls
  `formatVideoCommentProviderPayload`. `packages/shared/package.json`: the
  `./videoCommentContext` export.
- `apps/web/src/composerDraftStore.ts`: the `extraContexts` field in the draft and in what is
  stored, kept by the normalizer, `partialize` and hydration; `addExtraContexts` and
  `setExtraContexts`; the "has content" checks; clearing with the rest of the composer.
- `apps/web/src/lib/composerContextRecords.ts`: `buildMessageContext` takes `extraContexts`.
- `apps/web/src/components/ChatView.logic.ts`: `extraContexts` in the plan follow-up and send
  snapshots; a snapshot also knows which records and images a failed send puts back.
  `deriveComposerSendState` takes `extraContextCount`, so tags alone can be sent.
- `apps/web/src/components/chat/chatViewSend.ts`: a failed send restores those.
- `apps/web/src/components/chat/useComposerSend.ts`: reads `extraContexts` from the composer,
  lets `useCommentChipSend` make comment tags ready (the only `await` it adds, and only for a draft
  that holds one), and passes the result on with the other contexts.
- `apps/web/src/components/chat/ChatComposer.tsx`: `extraContexts` in `getSendContext`, in the
  send state and in the chips' records; a deleted tag takes its record out of the draft, and undo
  brings it back; the `removeExtraContext` action for a focused tag.
- `apps/web/src/components/chat/composerContextUndo.ts`: the `extras` map for that undo.
- `apps/web/src/components/chat/useQueuedRunEdit.ts`: `extraContexts` in an edited queued
  message; a comment whose picture the edit removed stops naming it.
- `apps/web/src/components/chat/timelineMinimapItems.ts`: the minimap's preview and its
  screen-reader name show an inline tag as its words, not as link markup.
- `apps/web/src/index.css`: two rules at the end, for a comment tag's line in the chat box and the
  box's height while it holds tags.
- `apps/web/src/components/chat/useComposerStash.ts`: the stash keeps and clears them.
- `apps/web/src/components/chat/useComposerContextImport.ts`: a pasted or unstashed
  `video-comment` record goes back into `extraContexts`, without the picture a sent message bound.
- `apps/web/src/components/contextPresentationRegistry.ts`: the kind's definition.
- `apps/web/src/components/composerContextPresentation.tsx`: the `extra` draft record, the
  chip's handler in the chat box and the optional `removeExtraContext` action.
- `apps/web/src/components/chat/UserMessageContextChips.tsx`: the chip's handler in a sent
  message.
- `apps/web/src/components/chat/TimelineUserMessageRow.tsx` and `TimelineUserMessageRow.logic.ts`:
  a sent comment's picture is found through its image record and is not shown again as the
  message's own media (`videoCommentPictureIds` and `isChipOwnedImage`, which also covers preview
  annotations as before).
- `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`: the session it starts a turn on
  reports the message once the provider accepted the turn (`SentComments.reportingAcceptedTurn`).
- `apps/server/src/orchestration-v2/ProviderTurnControlService.ts`: a steered message is reported
  after `steerTurn` succeeds.
- `apps/server/src/server.ts`: `SentComments.layer` for the orchestration, and
  `SentCommentsReactor.layerWithStore` (the reactor with the comment store) in its place.

Both orchestration services read `SentComments` with `Effect.serviceOption`, so upstream's own
tests and layers need no change, and without the service nothing is reported. The chip uses the
existing `video` accent; `ContextChip.tsx` and `contextChipAccents.ts` are unchanged.

### The assistant's comment tools (S7V-085)

`video_comments`, `video_comment_picture` and `video_comment_resolve`, and the built-in skills
`fix-comments` and `review-comments` ([how](internals/comments.md#the-assistants-tools)). The new
code is in `apps/server/src/comments/AgentComments.ts` and `pngCheck.ts`, the video toolkit and
`apps/server/skills/skills/`. Upstream files changed, each with a small, additive edit:

- `apps/server/src/mcp/McpHttpServer.ts`: `registerVideoCommentPicture`, beside
  `registerVideoFrame`, and its line in `layerVideoToolkit`.
- `apps/server/src/mcp/McpTools.testkit.ts` and `apps/server/src/server.ts`: the `AgentComments`
  service, mocked and provided.
- `packages/provider-core/src/server/orchestrationInstructions.ts`: one sentence on resolving
  comments in the video edit line. `apps/server/src/provider/CodexDeveloperInstructions.test.ts`,
  `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts` and
  `ClaudeCapabilitiesProbe.test.ts`: its size and the two skills' names.
- `apps/server/src/provider/Drivers/ClaudeSkills.ts`: a built-in skill's `short_description` is
  read from `agents/openai.yaml` beside `display_name` and sent as `shortDescription`.
- `apps/web/src/components/chat/ComposerCommandMenu.tsx`: one rule, `friendlySkill`. A skill
  whose source is "system" and that has a friendly name (the app's built-in skills, and Codex's
  own bundled skills that carry a display name) shows its whole name, no "System" badge, and its
  description on a second line when the menu is narrow. Every other item is drawn as upstream.
- `apps/web/src/components/chat/useComposerMenuItems.ts` and `ChatComposer.tsx`: `videoProject`,
  for the / menu's line about a comment skill the assistant does not get.
- `apps/web/src/components/chat/useComposerSend.ts`: a comment skill sent with no comment tagged
  is held (`isCommentSkillWithoutComments`).
- `packages/contracts/src/composerContext.ts`, `apps/web/src/lib/extraContexts.ts`: `stillRemoved`
  on a `video-comment` record, set when the creator takes its picture out of a queued message.
- `apps/server/src/provider/agentContextBudget.json`: the measured sizes.
- `evals/mcp-tool-use/run.ts`, `run.test.ts` and `README.md`: the `expect.comments` rule and the
  cases in `cases/video-comments.ndjson`.
- `apps/web/src/components/chat/ComposerCommandMenu.browser.test.tsx`: one test and its
  screenshots.

### Comment rows, names and keys (S7V-123)

`video_comment_resolve` takes `open: true` to leave a comment open with why
([how](internals/comments.md#the-assistants-tools)); the rows, the tab's label and the marks'
colour are s7video code. Upstream files changed, each with a small, additive edit:

- `apps/web/src/components/RightPanelTabs.tsx`: a press on the empty tab strip keeps focus in the
  Editor (`keepEditorKeysOnStripPress`), and pressing the active Editor tab hands its keys back
  (`handBackEditorKeys`), both from `lib/editorKeys.ts`. Tested in
  `RightPanelTabs.focus.browser.test.tsx`.
- `apps/web/src/index.css`: `--color-comment-mark`, so the marks have their own theme token.
- `apps/web/src/themePalette.ts` and `themePalette.test.ts`: `--comment-mark` from the theme's
  `comment.mark`.
- `apps/server/src/provider/agentContextBudget.json`: the measured sizes (+74 bytes each for the
  full and video tool lists).

### Comment tags in order and lined up (S7V-124)

A tag added to the chat box goes in the order of the video, and a deleted tag takes one of its
spaces with it ([how](internals/comments.md#in-the-chat)). The placement is in
`apps/web/src/editor/commentChips.ts` and `apps/web/src/lib/extraContexts.ts`, the spacing in
`apps/web/src/editor/commentTagSpacing.ts`. Upstream files changed, each with a small, additive
edit:

- `apps/web/src/composerDraftStore.ts`: `placeReference` in `ComposerContextAddOptions`, passed
  on to `addExtraContexts`.
- `apps/web/src/components/ComposerPromptEditorTiptap.tsx`: `CommentTagSpacingExtension` in the
  editor's extensions.
- `apps/web/src/index.css`: a tag's line keeps `1ch` for the space after it, so it holds in any
  prompt font.
- `packages/shared/src/composerContextReferences.ts`: `composerContextReferencesAsWords`, which
  also turns a broken or nested context link into its words. `composerContextReferences.test.ts`:
  its tests.
- `apps/web/src/components/chat/timelineMinimapItems.ts`: the minimap uses it.
  `timelineMinimapItems.test.ts`: one test.

### Comment fix eval, stricter (S7V-126)

- `evals/mcp-tool-use/run.ts`: `expect.comments` gains `mayEdit`, the net-effect fix check (with
  each comment's `frame` for splits, and the tool's wrapped op form) and the `open` flag; a `<tool>:open` mock answers calls with `open: true`; `runSample` is exported for
  `run.test.ts`, which replays a turn with a scripted model.
- `evals/mcp-tool-use/run.test.ts` and `README.md`: the tests and the rules.

## Media data assets (S7V-035)

The timeline's waveform peaks and filmstrip tiles are files the media service writes per clip. They
are served through the existing `project-media` asset route, so these upstream files have small,
additive edits:

- `contracts/assets.ts`: the `project-media` resource takes an optional `part`, which file of a
  `peaks` or `filmstrip` variant; the server refuses it for the other variants.
- `assets/AssetAccess.ts`: the token's claims carry the `part`, and both issuing and serving pass it
  to `MediaLibraryService.resolveVariant`, so a token names one file and is re-checked on every
  request as before.
- `apps/web/src/assets/assetUrls.ts`: `useAssetUrlMinter` mints URLs on demand for code outside
  React (the timeline's media-tiles worker); `refresh` mints a new token for an expired URL.

## Caption stills by key (S7V-079)

The player's caption stills are served by the existing asset route, so two upstream files have
small, additive edits:

- `assets/AssetAccess.ts`: a `caption-stills` claim names a project and a look folder, so one
  signed token covers that folder's stills; `issueCaptionStillsUrl` mints it for `captions.stills`.
  Serving it calls `export/captionStillFile.ts` (new code), which re-resolves the project,
  refuses anything but the engine's own file names, and opens the still with `openMediaFile`, as
  `project-media-exact` does, so the response streams the checked descriptor.
- `assets/AssetAccess.test.ts`: the shared test setup changes, so an upstream merge may conflict
  there: new imports (`Project`, `issueCaptionStillsUrl`, `ProjectService`), a `projectRoots` map,
  and a `ProjectService` mock in `layerTest`. A new `caption stills (S7V-079)` block tests serving a
  still and refusing bad paths, links and tokens.

## Window focus (S7V-074)

**This changes upstream window behaviour on macOS**, so an upstream merge that touches window
reveals needs a look. An automatic reveal (the first reveal after launch, the splash, the startup
recovery window, a dev watcher restart) no longer pulls the app in front of the app the user is
working in; only user actions take focus. These upstream desktop files have small edits:

- `electron/ElectronWindow.ts`: `reveal` takes `{ steal }`. Without it, on macOS, when the app is
  not active, a hidden window is shown inactive behind the frontmost app and `app.focus` is not
  called. Other platforms are unchanged.
- `window/DesktopWindow.ts`: `activate` (Dock, app menu, links, capture) and the reveal after a
  sent action pass `steal: true`; a user reveal that arrives before the first reveal makes that one
  take focus. The splash reveals through `reveal`. In development, DevTools open with
  `activate: false`, and not again after a watcher restart.
- `app/DesktopLaunchLinks.ts`, `ipc/methods/providerAuth.ts` (return from provider sign-in) and
  `ipc/methods/window.ts` (`revealWindow`, a notification click) pass `steal: true`.
- `app/DesktopStartupRecovery.ts`: the recovery window reveals through `reveal` instead of `show()`.
- `scripts/dev-electron.mjs` sets `S7VIDEO_DESKTOP_DEV_RESTART=1` on a watcher relaunch;
  `app/DesktopConfig.ts` reads it and `app/DesktopEnvironment.ts` exposes `isDevelopmentRestart`.

## The Editor owns its keys (S7V-101)

While focus is in the Editor panel or the file view (both marked `data-editor-keys`, see
`apps/web/src/lib/editorKeys.ts`), their shortcuts act there and never reach the chat. These
upstream files have small edits:

- `components/chat/composerFocusRedirect.ts`: type-to-focus (`shouldTypeToFocusComposer`) leaves
  keys pressed in such a region alone, so S splits on the timeline instead of typing into the
  composer. Paste-to-focus is unchanged: a paste there still goes to the composer.
- `components/ChatView.logic.ts`: `shouldRefocusComposerOnWindowFocus` keeps focus in such a region
  when the window comes back.
- `components/chat/useComposerStash.ts`: Mod+S does not stash a prompt from such a region.
- `components/AppSidebarLayout.tsx`: Mod+Z there undoes the edit, not a thread action.
- `components/files/FilePreviewPanel.tsx`: the editable file surface is such a region, and Mod+S
  saves the file at once through `flushFileSaveSession` (`components/files/fileSaveSessions.ts`).
- Tests: `components/ChatView.logic.browser.test.ts`,
  `components/chat/useChatShortcuts.browser.test.tsx` and `components/files/fileSaveSessions.test.ts`.
- `docs/internals/web-ui.md`: the Editor's layout paragraph now says how the player gets space
  first (`PLAYER_SHARE`), how the notices fit and open, and when the tabs and the timeline give
  way.

## Dev profile per worktree (S7V-073)

A desktop dev app started from a linked git worktree gets its own Electron profile, so it neither
hands off to another checkout's app through the single-instance lock nor shares its storage. The
main checkout keeps the shared `s7video-dev` profile, and packaged builds ignore the setting.

- `scripts/dev-runner.ts`: in `dev:desktop` from a linked worktree, sets
  `S7VIDEO_DESKTOP_DEV_PROFILE_DIR` to `<dev home>/electron-profile`.
- `app/DesktopConfig.ts` reads it and `app/DesktopEnvironment.ts` exposes `devProfileDirectory`.
- `app/DesktopUserData.ts`: `resolveUserDataPath` uses that folder for an unpackaged dev app, and
  the branded profile folder otherwise.

## Dev and test tooling (S7V-125)

A dev home starts on the free replay provider, and the tests that could hang or reload fail fast.

- `apps/server/src/provider/ProviderInstanceRegistryHydration.ts`: **this changes upstream
  behaviour in dev servers.** `seedDevReplayInstance` also makes `Replay (dev)` the default model
  when the home has none and Replay is on, so a new thread no longer takes the first (paid)
  provider. Packaged and desktop builds, which have no dev URL, are unchanged. Its test file gains
  the cases.
- `apps/web/vite.config.ts` and `apps/server/vite.config.ts`: a Vitest run points Playwright at
  s7video's own browsers folder (`scripts/lib/playwright-browsers.ts`, filled by
  `pnpm test:browsers:install`); the web browser project also pre-bundles the 27 packages the
  dependency scanner misses, so a cold cache optimizes once. `apps/web/tsconfig.json` lists the
  helper, and the root `package.json` gains the script.
- `.github/workflows/ci.yml` (`test_web`, `test_server`) and `.github/workflows/release.yml` (the
  web and server test jobs): a step sets `PLAYWRIGHT_BROWSERS_PATH=$HOME/.cache/ms-playwright`, the
  folder their existing steps install into and cache, which the helper honours. The upstream install,
  cache and system-dependency steps are unchanged.
- `docs/internals/testing.md` and `docs/internals/providers.md`: the wait limits, the browsers
  folder, the Replay default and Codex in a dev home.

## Packaged builds after the strip (S7V-111)

S7V-002 removed upstream's Cursor runtime-dependency list from
`scripts/lib/cli-external-packages.ts`. That list was the only rule that staged `undici` into the
packaged server, which `apps/server/src/outboundHttp.ts` loads with `createRequire`, so the DMG
build failed its self-containment check. `undici` is now in `CLI_RUNTIME_EXTERNAL_PREFIXES`.

- `native/resource-monitor/rust-toolchain.toml` (new) pins Rust 1.95.0, which `sysinfo` 0.39 needs.
- `scripts/build-desktop-artifact.ts`: `stageResourceMonitor` runs `cargo build` from the crate
  folder instead of the repo root, so rustup applies that pin.

## Licensing (S7V-004)

`LICENSE` is T3 Code's MIT licence with a second line, `Copyright (c) 2026 s7video contributors`.
`NOTICE` credits T3 Code and the OpenCut classic timeline code the timeline adapts (S7V-033), and
lists the Claude Agent SDK as the one proprietary part (ADR-002).

**REUSE without touching upstream files.** `pnpm reuse:lint` passes for every tracked file, but no
T3 Code file gets an SPDX header. One catch-all `**` annotation in `REUSE.toml` gives every file
both holders (`2026 T3 Tools Inc.`, `2026 s7video contributors`) and MIT, the same statement as
`LICENSE`; adding headers to the ~4,600 upstream files would conflict with every upstream merge.
Who changed which line is in git history. Files s7video creates carry their own header, which wins
(`precedence = "closest"`). Later `REUSE.toml` entries name third-party code and media copied into
the repo: the opencode Office viewers, Ionic keyboard code, libghostty-vt, the Symbols Nerd Font
(3.4.0; MIT AND OFL-1.1 AND CC-BY-4.0 AND Apache-2.0 AND Unlicense, from its glyph sets), the CC0
sounds, the SPDX licence templates, the Linux `libatomic.LICENSE` (GPL-3.0-or-later WITH
GCC-exception-3.1) and the two Hyprland protocol XMLs (BSD-3-Clause). Changelog entries of finished tickets are frozen, so they are
covered there too rather than edited.

**`pnpm licenses:check`** (`scripts/licenses-check.ts`) reads `pnpm licenses list` for the whole
workspace and checks every installed package against `licenses.allowlist.json`. Production
packages must match the allowlist. Packages only build and test tools pull in are checked too; one
dev-only package, `truncate-utf8-bytes` (WTFPL, under electron-builder), is allowed by name (PO
decision, ADR-003 amendment). Dual licences take the permissive option (ADR-003): jszip under MIT,
dompurify under Apache-2.0; an election only picks among OR options. A patched MPL-2.0 package fails,
whether `patchedDependencies` names a version, a range or just the package. Missing metadata is
filled from `packageOverrides` in `third-party-licenses.config.json` (which also feeds the in-app
notices), but an override that disagrees with what a package declares fails rather than wins.
`licenses.exceptions.json` holds reviewed exceptions, each naming its ADR, a version range and the
`package.json` licence the review saw; today only `@anthropic-ai/claude-agent-sdk` (ADR-002,
`>=0.3.276 <0.4.0`). Rust crates under `native/` are not scanned here.

**What the check does not see.** It scans the repository's locked install. The desktop build
stages its own production `node_modules` with `vp install --prod` (`scripts/build-desktop-artifact.ts`),
resolved without the lockfile, so a transitive dependency could change between the scan and
`app.asar`. Scanning the staged install, or staging from the lockfile, is a follow-up for
S7V-009/S7V-011.

**Notices config.** S7V-004 dropped the `packageOverrides` for packages the strip tickets removed
(Expo and mobile tooling, `@electron-webauthn/*`, `objc-js`, the opencode SDK and others no longer
in `pnpm-lock.yaml`). It added custom notices for T3 Code and for Chromium inside Electron
(electron-builder already moves `LICENSES.chromium.html` into the app's `Contents/Resources`), and
shows the Claude Agent SDK as "Proprietary (Anthropic Commercial Terms)". The ticket asked to carry
`@pierre/diffs`' NOTICE, but `@pierre/diffs@1.6.1` ships no NOTICE file (only `LICENSE.md`); the
generator would pick one up automatically if a later version adds it.

## Merging upstream

Monthly, or when an upstream fix is needed:

```bash
git fetch upstream
git switch -c chore/upstream-merge-YYYY-MM main
git merge upstream/main
```

1. Removed paths show up as modify/delete conflicts. Resolve them by keeping them deleted:
   `git rm -r <path>` (for example `apps/mobile`, `packages/provider-cursor`).
2. Expect conflicts in the files this fork rewired: `apps/server/src/provider/builtInDrivers.ts`,
   `apps/server/src/server.ts`, `packages/client-runtime/src/providerClients.ts`, the two
   `*-definitions/src/registry.ts` files, `package.json`, `pnpm-workspace.yaml`, `knip.jsonc`,
   `vite.config.ts`, `third-party-licenses.config.json`, and the CI workflows.
3. Take T3 Code's new database migrations unchanged; s7video's have their own sequence
   ([s7video's database migrations](#s7videos-database-migrations-adr-010)).
4. Review every change under `packages/provider-*`, `packages/contracts` and
   `apps/server/src/provider` by hand: provider-layer and contract changes are where upstream
   behaviour reaches s7video. New upstream providers or hosts are not added unless a ticket asks.
5. Run `pnpm install` (the lockfile must update cleanly), then `pnpm typecheck`, `pnpm lint`,
   `pnpm knip:check`, `pnpm fmt:check` and `pnpm test`, and re-run
   `rg -n "provider-(cursor|fx|grok|muse|opencode|pi)|source-control-(github|gitlab|bitbucket|azure-devops|forgejo|gitcafe)|onepassword|@cursor/sdk|@muse-code/sdk" --hidden -g '!node_modules' -g '!pnpm-lock.yaml'`
   to catch re-introduced references.
6. Open a PR for the merge branch; it gets the same independent review as any card.

## Lockfile drift

Dropping the mobile catalog and overrides lets pnpm resolve react-native and Expo peers of kept web
dependencies (`@legendapp/list`, `morphicons`) on its own. That added 26 package versions the base
lock did not have (Expo config and modules, `noxcturnal` and its platform binaries, `xcode`). All are
MIT except `xcode` (Apache-2.0), so all are on the licence allowlist, and none is bundled at runtime.
The list is in the planning repo at `evidence/S7V-002/lockfile-delta.tsv`.

## Managed Codex for ChatGPT (S7V-113)

"Continue with ChatGPT" keeps T3 Code's managed Codex: it downloads a pinned release into
`<data folder>/tools/codex/<version>/` and signs in through the browser. Nothing it runs uses the
user's `~/.codex`. These upstream files differ:

- `apps/server/src/provider/CodexInstallation.ts`: the pin is Codex 0.170.0 on every platform, from
  the release's own sizes and SHA-256 digests. s7video's video tools need 0.159 or later. The
  install checks (`codex --version`, `codex app-server --help`, for the managed copy and a Codex on
  `PATH`) run with `CODEX_HOME=<data folder>/tools/.codex-probe-home`, because Codex 0.170 writes
  `CODEX_HOME/tmp/arg0-macos/` (by default `~/.codex`) even for `--version`.
- `apps/server/src/provider/model-manifest.json`: 0.159 is the supported floor; 0.156 to 0.158 are
  `graceful`. So the managed install no longer reuses a Codex 0.156 to 0.158 found on `PATH`, and an
  older managed copy is replaced by the pin. An upstream pin bump must stay at 0.159 or later.
- `apps/server/src/provider/CodexManagedHome.ts`: **this changes upstream behaviour.** When the
  account's settings name no `CODEX_HOME` path, every managed account keeps Codex's state
  (sessions, databases, logs, skills) in `<data folder>/userdata/providers/codex-home` (`dev/`
  instead of `userdata/` in development), not the user's `~/.codex`. Extra accounts keep their
  private shadow home beside it, and the shared folders it links to are created there too, so a
  person's own Codex config doesn't change how s7video's assistant behaves. "Use existing CLI"
  still uses `~/.codex` (or `CODEX_HOME`). Managed threads started before this change live in
  `~/.codex` and can't be resumed.
- `apps/server/src/provider/Drivers/codexUsage.ts` and `Drivers/CodexDriver.ts`: the Usage page
  reads managed accounts' sessions from that same folder (`resolveManagedCodexHomeLayout`), so
  `ServerConfig` joins the Codex usage reader's requirements.
- `apps/server/src/project/AgentSessionScanner.ts`: the import scan skips managed Codex accounts;
  their sessions are this app's own threads. A "Use existing CLI" account still offers `~/.codex`.

## Packaging groundwork: upstream tests and shared files (S7V-110)

The Sprint 06 cards (S7V-111 to S7V-114, S7V-016) also added cases to these upstream test files,
so an upstream merge may conflict there:

- `scripts/lib/cli-external-packages.test.ts` (S7V-111): `undici` stays a staged runtime external.
- `scripts/build-desktop-artifact.test.ts` (S7V-111, S7V-112, S7V-016): the Rust pin, the engine
  runtime and FFmpeg extra resources, the macOS minimum, and the refusal of Intel and universal
  Mac builds.
- `apps/desktop/src/backend/DesktopBackendConfiguration.test.ts` (S7V-112, S7V-016): the
  `S7VIDEO_PACKAGED`, `S7VIDEO_PYTHON`, `S7VIDEO_ENGINE_DIR`, `S7VIDEO_FFMPEG` and
  `S7VIDEO_FFPROBE` variables when packaged, and none of them in dev.
- `apps/server/src/provider/CodexInstallation.test.ts`, `apps/server/src/project/AgentSessionScanner.test.ts`
  and `apps/server/src/usage/UsageService.test.ts` (S7V-113): the probe `CODEX_HOME`, and managed
  Codex accounts read from the data folder.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAgentSdkQueryRunner.test.ts`,
  `apps/server/src/textGeneration/ClaudeTextGeneration.test.ts` and its fake CLI
  `apps/server/src/textGeneration/testing/ClaudeTextGeneration.fixture.mjs` (S7V-114): the
  `DEVELOPER_DIR` a process gets when it starts.

Shared upstream files with additive edits: the root `package.json` (the `build:engine-runtime`,
`build:ffmpeg-helper` and `smoke:packaged-engine` scripts), `third-party-licenses.config.json` (the
Python runtime and FFmpeg helper notices) and `CONTRIBUTING.md` (the bzip2 and SQLite blessing row
of the licence table).

Upstream docs pages the cards edited:

- `docs/user/providers-codex.md` (S7V-113): the managed Codex and where it keeps its files.
- `docs/operations/development.md` (S7V-111, S7V-112, S7V-016): the macOS DMG prerequisites, the
  pinned Rust toolchain, and the engine runtime and FFmpeg helper build steps.
- `docs/internals/open-source-licenses.md` (S7V-112, S7V-016): how the bundled Python and the
  FFmpeg helper are checked and where their licence texts ship.
