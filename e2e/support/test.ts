// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off - Test harness; no Effect runtime.
// Playwright fixtures for E2E specs (S7V-019). Import `test` and `expect` from here, not from
// `playwright/test`: every test then records its network traffic and fails on a denied host.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  test as base,
  expect,
} from "playwright/test";

import {
  DENIED,
  describeViolations,
  findViolations,
  hostOfUrl,
  type NetworkPolicy,
  type NetworkRequest,
  readServerLog,
  withoutQuery,
} from "./networkLog.ts";
import { BROWSER_NETWORK_LOG, E2E_ENV, SCREENSHOT_DIR, TEST_RESULTS } from "./paths.ts";

export { expect };

export const WINDOW_SIZES = {
  large: { width: 1440, height: 900 },
  minimum: { width: 1180, height: 760 },
} as const;
export type WindowSize = keyof typeof WINDOW_SIZES;
export type Theme = "dark" | "light";
export const THEMES: ReadonlyArray<Theme> = ["dark", "light"];

/** The server `pnpm e2e` started for this run. */
export function e2eServer(): {
  readonly baseUrl: string;
  readonly token: string;
  readonly networkLog: string;
} {
  const baseUrl = process.env[E2E_ENV.baseUrl];
  const token = process.env[E2E_ENV.token];
  const networkLog = process.env[E2E_ENV.networkLog];
  if (!baseUrl || !token || !networkLog) {
    throw new Error("Run E2E specs with `pnpm e2e`: it starts the server they need.");
  }
  return { baseUrl, token, networkLog };
}

/** Records what the browser and the server reach while one test runs. */
export class NetworkRecorder {
  readonly browser: NetworkRequest[] = [];
  readonly #serverLog: string;
  readonly #serverStart: number;

  constructor(serverLog: string) {
    this.#serverLog = serverLog;
    this.#serverStart = NodeFS.existsSync(serverLog) ? NodeFS.statSync(serverLog).size : 0;
  }

  record(context: BrowserContext): void {
    const add = (url: string, kind: string) => {
      // data:, blob: and about: URLs never leave the browser.
      if (!/^(?:https?|wss?):/i.test(url)) return;
      this.browser.push({
        source: "browser",
        host: hostOfUrl(url),
        url: withoutQuery(url),
        process: kind,
      });
    };
    context.on("request", (request) => add(request.url(), request.resourceType()));
    context.on("page", (page) => page.on("websocket", (socket) => add(socket.url(), "websocket")));
  }

  /** Server-side requests since this recorder was made. */
  server(): ReadonlyArray<NetworkRequest> {
    return readServerLog(this.#serverLog, this.#serverStart).requests;
  }

  all(): ReadonlyArray<NetworkRequest> {
    return [...this.browser, ...this.server()];
  }

  expectClean(policy: NetworkPolicy = { deny: DENIED }, requests = this.all()): void {
    const violations = findViolations(requests, policy);
    expect(violations, describeViolations(violations)).toEqual([]);
  }
}

/** The pairing URL for the run's reusable token; each new browser context signs in with it. */
function pairingUrl(): string {
  const { baseUrl, token } = e2eServer();
  return `${baseUrl}/pair#token=${token}`;
}

/**
 * A signed-in app in its own browser context, at a window size and theme (the system appearance,
 * which the app follows by default). It opens on an empty new thread unless `newThread` is false.
 */
export async function openApp(
  browser: Browser,
  options: {
    readonly size?: WindowSize;
    readonly theme?: Theme;
    readonly network?: NetworkRecorder;
    readonly newThread?: boolean;
  } = {},
): Promise<{ readonly context: BrowserContext; readonly page: Page }> {
  const theme = options.theme ?? "dark";
  const context = await browser.newContext({
    viewport: WINDOW_SIZES[options.size ?? "large"],
    colorScheme: theme,
  });
  options.network?.record(context);
  const page = await context.newPage();
  await page.goto(pairingUrl());
  await page.waitForURL((url) => !url.pathname.startsWith("/pair"));
  await expect(composer(page)).toBeVisible();
  await expect(page.locator("html")).toHaveClass(theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
  if (options.newThread !== false) await newThread(page);
  return { context, page };
}

/** Starts an empty thread in the current project, as the sidebar's New thread button does. */
export async function newThread(page: Page): Promise<void> {
  const before = page.url();
  await page.getByRole("button", { name: "New thread" }).first().click();
  await page.waitForURL((url) => url.href !== before);
  await expect(composer(page)).toBeVisible();
  await expect(page.getByText(REPLAY_REPLY)).toHaveCount(0);
}

export function composer(page: Page): Locator {
  return page.getByTestId("composer-editor");
}

/**
 * Opens Settings from the sidebar, then a section by its name in the settings list. In-app
 * navigation, not `page.goto`: a full load reboots the app behind its splash screen.
 */
export async function openSettings(page: Page, section?: string): Promise<void> {
  if (!new URL(page.url()).pathname.startsWith("/settings")) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.waitForURL((url) => url.pathname.startsWith("/settings"));
  }
  if (section === undefined) return;
  await page.getByRole("treeitem", { name: section, exact: true }).click();
  await page.waitForURL((url) => url.pathname.startsWith(`/settings/${section.toLowerCase()}`));
}

/** The closing line of the `Replay (dev)` showcase turn. */
export const REPLAY_REPLY = "This turn is a replay.";

/**
 * Types a message in an empty thread's composer and sends it with Enter. The E2E home starts on
 * the free `Replay (dev)` provider (S7V-125), so this plays the recorded showcase turn. Replay's
 * agent takes no images, so a message with an image attached fails instead.
 */
export async function sendMockedTurn(page: Page, text: string): Promise<void> {
  const replies = page.getByText(REPLAY_REPLY);
  // The thread list is virtualized, so earlier replies may come and go: count from zero.
  await expect(replies, "sendMockedTurn needs an empty thread (newThread)").toHaveCount(0);
  await composer(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
  await expect(replies).toHaveCount(1);
}

/** The name the app shows for this computer (`ServerEnvironmentLabel.ts`). */
function computerName(): string {
  try {
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Test harness; no Effect runtime.
    if (NodeOS.platform() === "darwin") {
      return NodeChildProcess.execFileSync("scutil", ["--get", "ComputerName"], {
        encoding: "utf8",
      }).trim();
    }
  } catch {
    // Fall back to the host name, as the app does.
  }
  return NodeOS.hostname();
}

/**
 * Saves `test-results/ux/<name>-<width>x<height>-<theme>.png`. This computer's name is always
 * masked; `mask` hides other parts that are not synthetic test data.
 */
export async function screenshot(
  page: Page,
  name: string,
  options: { readonly mask?: ReadonlyArray<Locator> } = {},
): Promise<string> {
  const viewport = page.viewportSize();
  const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  const file = NodePath.join(
    SCREENSHOT_DIR,
    `${name}-${viewport?.width ?? 0}x${viewport?.height ?? 0}-${dark ? "dark" : "light"}.png`,
  );
  if (!NodePath.resolve(file).startsWith(`${TEST_RESULTS}${NodePath.sep}`)) {
    throw new Error(`Screenshots stay in test-results/: ${name}`);
  }
  const mask = [page.getByText(computerName(), { exact: true }), ...(options.mask ?? [])];
  await page.screenshot({ path: file, mask });
  return file;
}

interface Fixtures {
  readonly size: WindowSize;
  readonly theme: Theme;
  readonly network: NetworkRecorder;
  readonly app: Page;
}

export const test = base.extend<Fixtures>({
  size: ["large", { option: true }],
  theme: ["dark", { option: true }],
  network: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures must destructure their first argument.
    async ({}, use) => {
      const recorder = new NetworkRecorder(e2eServer().networkLog);
      await use(recorder);
      NodeFS.appendFileSync(
        BROWSER_NETWORK_LOG,
        recorder.browser.map((request) => `${JSON.stringify(request)}\n`).join(""),
      );
      recorder.expectClean();
    },
    { auto: true },
  ],
  app: async ({ browser, size, theme, network }, use) => {
    const { context, page } = await openApp(browser, { size, theme, network });
    await use(page);
    await context.close();
  },
});
