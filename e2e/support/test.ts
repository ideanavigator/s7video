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
import { type E2eServer, type RunningServer, startServer } from "./server.ts";

export { expect };
export type { E2eServer };

export const WINDOW_SIZES = {
  large: { width: 1440, height: 900 },
  minimum: { width: 1180, height: 760 },
} as const;
export type WindowSize = keyof typeof WINDOW_SIZES;
export type Theme = "dark" | "light";
export const THEMES: ReadonlyArray<Theme> = ["dark", "light"];

/** The server `pnpm e2e` started for the whole run, shared by every spec file. */
export function e2eServer(): E2eServer {
  const baseUrl = process.env[E2E_ENV.baseUrl];
  const token = process.env[E2E_ENV.token];
  const networkLog = process.env[E2E_ENV.networkLog];
  const home = process.env[E2E_ENV.home];
  const project = process.env[E2E_ENV.project];
  if (!baseUrl || !token || !networkLog || !home || !project) {
    throw new Error("Run E2E specs with `pnpm e2e`: it starts the server they need.");
  }
  return { baseUrl, token, networkLog, home, project };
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

/**
 * A signed-in app in its own browser context, at a window size and theme (the system appearance,
 * which the app follows by default). It opens on an empty new thread unless `newThread` is false.
 * Every context records its traffic in `network`, so no page escapes the network check.
 */
export async function openApp(
  browser: Browser,
  options: {
    readonly server: E2eServer;
    readonly network: NetworkRecorder;
    readonly size?: WindowSize;
    readonly theme?: Theme;
    readonly newThread?: boolean;
  },
): Promise<{ readonly context: BrowserContext; readonly page: Page }> {
  const theme = options.theme ?? "dark";
  const context = await browser.newContext({
    viewport: WINDOW_SIZES[options.size ?? "large"],
    colorScheme: theme,
  });
  options.network.record(context);
  const page = await context.newPage();
  // The run's reusable token; each new browser context signs in with it.
  await page.goto(`${options.server.baseUrl}/pair#token=${options.server.token}`);
  await page.waitForURL((url) => !url.pathname.startsWith("/pair"));
  await expect(newThreadButton(page).or(projectsHeading(page)).first()).toBeVisible();
  await expect(page.locator("html")).toHaveClass(theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
  if (options.newThread !== false) await newThread(page);
  return { context, page };
}

// T3 Code's sidebar has "New thread"; the editor shell (S7V-148) has "New chat in <project>" in
// the chat header.
function newThreadButton(page: Page): Locator {
  return page.getByRole("button", { name: /^New (thread|chat)\b/ }).first();
}

// The editor shell's start page is Projects (S7V-149), which lists only video projects.
function projectsHeading(page: Page): Locator {
  return page.getByRole("heading", { name: "Projects", level: 1 });
}

/**
 * Starts an empty chat as an editor does: the chat header's "New chat in <project>", or, with no
 * chat open (the Projects page, which lists video projects only), the New chat shortcut, which
 * starts one in the first project, the synthetic code project.
 */
export async function newThread(page: Page): Promise<void> {
  // A home without threads already shows a new draft; the click then keeps the same URL.
  if (await newThreadButton(page).isVisible()) await newThreadButton(page).click();
  else await page.keyboard.press("ControlOrMeta+Shift+N");
  await expect(composer(page)).toBeVisible();
  await expect(page.getByText(REPLAY_REPLY)).toHaveCount(0);
}

/**
 * Creates a video project with the sidebar's New video project dialog (S7V-149). It opens the
 * project's first chat, empty, with the Editor beside it.
 */
/**
 * Opens the project sidebar if it is folded: a small window folds it while a video project's
 * Editor is open (S7V-105). Retried, since the fold can land just after the chat shows.
 */
export async function showSidebar(page: Page): Promise<void> {
  const sidebar = page.locator('[data-slot="sidebar"]').first();
  const home = page
    .getByRole("navigation", { name: "Projects and chats" })
    .getByRole("link", { name: "Projects" });
  await expect(async () => {
    if ((await sidebar.getAttribute("data-state")) === "collapsed") {
      await page.getByRole("button", { name: "Toggle main sidebar" }).first().click();
    }
    await expect(sidebar).toHaveAttribute("data-state", "expanded", { timeout: 1_000 });
    await expect(home).toBeInViewport({ timeout: 1_000 });
  }).toPass();
}

export async function newVideoProject(page: Page, name: string): Promise<void> {
  await showSidebar(page);
  await page
    .getByRole("navigation", { name: "Projects and chats" })
    .getByRole("button", { name: "New video project" })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "New video project" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog).toBeHidden();
  await expect(composer(page)).toBeVisible();
  await expect(page.getByText(REPLAY_REPLY)).toHaveCount(0);
}

/** Pins a video project with its card's pin button on the Projects page. */
export async function pinProject(page: Page, name: string): Promise<void> {
  await page
    .getByRole("navigation", { name: "Projects and chats" })
    .getByRole("link", { name: "Projects" })
    .click();
  await expect(projectsHeading(page)).toBeVisible();
  const card = page.locator("[data-project-card]").filter({ hasText: name });
  await card.hover();
  await card.getByRole("button", { name: `Pin ${name}` }).click();
  await expect(card.getByRole("button", { name: `Unpin ${name}` })).toBeVisible();
}

export function composer(page: Page): Locator {
  return page.getByTestId("composer-editor");
}

/**
 * Opens Settings from the sidebar, then a section by its name in the settings list, and waits
 * until that section is the selected one. In-app navigation, not `page.goto`: a full load reboots
 * the app behind its splash screen.
 */
export async function openSettings(page: Page, section?: string): Promise<void> {
  const settings = page.getByRole("dialog", { name: "Settings" });
  if (!(await settings.isVisible())) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(settings).toBeVisible();
  }
  if (section === undefined) return;
  const item = settings.getByRole("treeitem", { name: section, exact: true });
  await item.click();
  await expect(item).toHaveAttribute("aria-selected", "true");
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
 * Saves `test-results/ux/<name>-<width>x<height>-<theme>.png`, or under `dir` (inside
 * test-results/) instead of `ux/`. This computer's name is always masked; `mask` hides other
 * parts that are not synthetic test data.
 */
export async function screenshot(
  page: Page,
  name: string,
  options: { readonly mask?: ReadonlyArray<Locator>; readonly dir?: string } = {},
): Promise<string> {
  const viewport = page.viewportSize();
  const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  const file = NodePath.join(
    options.dir ?? SCREENSHOT_DIR,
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
  /** The server under test: the run's shared one, or a fresh one (`useFreshHome`). */
  readonly server: E2eServer;
  readonly network: NetworkRecorder;
  readonly app: Page;
}

export const test = base.extend<Fixtures>({
  size: ["large", { option: true }],
  theme: ["dark", { option: true }],
  // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures must destructure their first argument.
  server: async ({}, use) => use(e2eServer()),
  network: [
    async ({ server }, use) => {
      const recorder = new NetworkRecorder(server.networkLog);
      await use(recorder);
      NodeFS.appendFileSync(
        BROWSER_NETWORK_LOG,
        recorder.browser.map((request) => `${JSON.stringify(request)}\n`).join(""),
      );
      recorder.expectClean();
    },
    { auto: true },
  ],
  app: async ({ browser, server, size, theme, network }, use) => {
    const { context, page } = await openApp(browser, { server, network, size, theme });
    await use(page);
    await context.close();
  },
});

let freshHomes = 0;

/**
 * Gives the tests of this file (or `describe` block) their own server on a new throwaway home, for
 * first-run and empty states. Call it at the top of the file;
 * the server starts before the first test and stops after the last. Costs one server start (about
 * 20 s).
 */
export function useFreshHome(): void {
  let fresh: RunningServer | undefined;
  freshHomes += 1;
  const label = `fresh-${freshHomes}`;
  // oxlint-disable-next-line no-empty-pattern -- Playwright hooks must destructure their first argument.
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(240_000);
    fresh = await startServer(`${label}-${NodePath.basename(testInfo.file, ".spec.ts")}`);
  });
  test.afterAll(async () => {
    await fresh?.stop();
  });
  test.use({
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures must destructure their first argument.
    server: async ({}, use) => {
      if (fresh === undefined) throw new Error("The fresh-home server did not start.");
      await use(fresh);
    },
  });
}
