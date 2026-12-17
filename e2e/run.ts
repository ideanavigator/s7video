// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off globalDate:off globalRandom:off - Test runner script; no Effect runtime.
// `pnpm e2e [-- <spec or Playwright args>]` (S7V-019): starts the web build (`dev-runner dev`) on a
// throwaway home, runs Playwright's headless Chromium against it, stops the server by the process
// group it spawned, then checks the server's network log from launch to quit.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

import {
  headlessShellFolder,
  playwrightBrowsersPath,
  playwrightPackageDir,
} from "../scripts/lib/playwright-browsers.ts";
import { assertThrowawayHome } from "./support/homeGuard.ts";
import {
  DENIED,
  describeViolations,
  findViolations,
  type NetworkRequest,
  readServerLog,
  summarizeHosts,
} from "./support/networkLog.ts";
import { BROWSER_NETWORK_LOG, E2E_ENV, RUN_DIR } from "./support/paths.ts";

const ROOT = NodePath.resolve(import.meta.dirname, "..");
const E2E_PACKAGE_JSON = NodePath.join(import.meta.dirname, "package.json");
const STARTUP_TIMEOUT_MS = 180_000;
const STOP_TIMEOUT_MS = 15_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

/** PIDs below `root`, for the few the server starts in process groups of their own. */
function descendants(root: number): ReadonlyArray<number> {
  const table = NodeChildProcess.execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" });
  const children = new Map<number, number[]>();
  for (const line of table.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid === undefined || ppid === undefined || Number.isNaN(pid)) continue;
    children.set(ppid, [...(children.get(ppid) ?? []), pid]);
  }
  const found: number[] = [];
  const queue = [root];
  while (queue.length > 0) {
    for (const child of children.get(queue.shift() ?? -1) ?? []) {
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

/** Stops the dev server by the process group of the PID this script spawned; never by name. */
async function stopServer(pid: number): Promise<void> {
  const tree = descendants(pid);
  if (groupAlive(pid)) process.kill(-pid, "SIGTERM");
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (groupAlive(pid) && Date.now() < deadline) await sleep(200);
  if (groupAlive(pid)) process.kill(-pid, "SIGKILL");
  for (const child of tree) {
    try {
      process.kill(child, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
}

interface StartedServer {
  readonly pid: number;
  readonly baseUrl: string;
}

function startServer(input: {
  readonly home: string;
  readonly token: string;
  readonly networkLog: string;
  readonly serverLog: string;
  readonly onSpawn: (pid: number) => void;
}): Promise<StartedServer> {
  const hook = NodeURL.pathToFileURL(
    NodePath.join(import.meta.dirname, "support/networkLogHook.mjs"),
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${hook.href}`].filter(Boolean).join(" "),
    S7VIDEO_E2E_NETWORK_LOG: input.networkLog,
    // A per-run token, so the developer's shared `.env` token never reaches the test browser.
    T3CODE_DEV_AUTH_TOKEN: input.token,
  };
  // Dev is single-origin (AGENTS.md); these would bake localhost into the bundle.
  delete env.VITE_HTTP_URL;
  delete env.VITE_WS_URL;
  delete env.S7VIDEO_HOME;
  const child = NodeChildProcess.spawn(
    process.execPath,
    ["scripts/dev-runner.ts", "dev", "--no-seed", "--home-dir", input.home],
    { cwd: ROOT, env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  if (child.pid === undefined) return Promise.reject(new Error("Could not start the dev server."));
  input.onSpawn(child.pid);
  const log = NodeFS.createWriteStream(input.serverLog);
  const pid = child.pid;
  return new Promise((resolve, reject) => {
    let webPort: string | undefined;
    let settled = false;
    const timer = setTimeout(() => {
      fail(`The dev server was not ready after ${STARTUP_TIMEOUT_MS / 1000} s.`);
    }, STARTUP_TIMEOUT_MS);
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`${message} Server log: ${NodePath.relative(ROOT, input.serverLog)}`));
    };
    const onLine = (raw: string) => {
      const line = raw.replaceAll(input.token, "<e2e-token>");
      log.write(`${line}\n`);
      webPort ??= /\[dev-runner\].*\bwebPort=(\d+)/.exec(line)?.[1];
      if (!settled && webPort !== undefined && /\bpairingUrl: /.test(line)) {
        settled = true;
        clearTimeout(timer);
        resolve({ pid, baseUrl: `http://localhost:${webPort}` });
      }
    };
    NodeReadline.createInterface({ input: child.stdout }).on("line", onLine);
    NodeReadline.createInterface({ input: child.stderr }).on("line", onLine);
    child.on("exit", (code, signal) => fail(`The dev server exited (${code ?? signal}).`));
  });
}

/**
 * Keeps every run free: the paid providers are off, and text generation (thread titles) points at
 * an instance that does not exist, so it fails at once instead of calling Codex, the default.
 * Chat turns go to `Replay (dev)` (S7V-125).
 */
function seedSettings(home: string): void {
  const stateDir = NodePath.join(home, "userdata");
  NodeFS.mkdirSync(stateDir, { recursive: true });
  const settings = {
    providerInstances: {
      codex: { driver: "codex", enabled: false },
      claudeAgent: { driver: "claudeAgent", enabled: false },
    },
    textGenerationModelSelection: { instanceId: "e2e-none", model: "none" },
  };
  NodeFS.writeFileSync(
    NodePath.join(stateDir, "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
}

function playwrightArgs(argv: ReadonlyArray<string>): ReadonlyArray<string> {
  return argv[0] === "--" ? argv.slice(1) : argv;
}

async function main(): Promise<number> {
  const browsers = playwrightBrowsersPath();
  const shell = headlessShellFolder(E2E_PACKAGE_JSON, "playwright");
  if (!NodeFS.existsSync(NodePath.join(browsers, shell))) {
    console.error(`e2e: ${shell} is missing from ${browsers}. Run \`pnpm test:browsers:install\`.`);
    return 1;
  }

  NodeFS.rmSync(RUN_DIR, { recursive: true, force: true });
  NodeFS.mkdirSync(RUN_DIR, { recursive: true });
  const networkLog = NodePath.join(RUN_DIR, "network.jsonl");
  const serverLog = NodePath.join(RUN_DIR, "server.log");
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7video-e2e-"));
  assertThrowawayHome(home, { userHome: NodeOS.homedir(), tempRoot: NodeOS.tmpdir() });
  seedSettings(home);
  const token = NodeCrypto.randomBytes(32).toString("hex");

  let serverPid: number | undefined;
  const cleanUp = async () => {
    if (serverPid !== undefined) await stopServer(serverPid);
    serverPid = undefined;
    NodeFS.rmSync(home, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals) => {
    void cleanUp().finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    console.log(`e2e: starting the web build on a throwaway home (${home})`);
    const server = await startServer({
      home,
      token,
      networkLog,
      serverLog,
      onSpawn: (pid) => {
        serverPid = pid;
      },
    });
    console.log(`e2e: server ready at ${server.baseUrl} (pid ${server.pid})`);

    const cli = NodePath.join(playwrightPackageDir(E2E_PACKAGE_JSON, "playwright"), "cli.js");
    const result = NodeChildProcess.spawnSync(
      process.execPath,
      [
        cli,
        "test",
        "--config",
        NodePath.join(import.meta.dirname, "playwright.config.ts"),
        ...playwrightArgs(process.argv.slice(2)),
      ],
      {
        cwd: ROOT,
        stdio: "inherit",
        env: {
          ...process.env,
          PLAYWRIGHT_BROWSERS_PATH: browsers,
          // Playwright 1.60's loader trips Node 26's module.register() deprecation on every worker.
          NODE_OPTIONS: [process.env.NODE_OPTIONS, "--disable-warning=DEP0205"]
            .filter(Boolean)
            .join(" "),
          [E2E_ENV.baseUrl]: server.baseUrl,
          [E2E_ENV.token]: token,
          [E2E_ENV.networkLog]: networkLog,
        },
      },
    );
    await cleanUp();

    const serverSide = readServerLog(networkLog);
    const browser = NodeFS.existsSync(BROWSER_NETWORK_LOG)
      ? NodeFS.readFileSync(BROWSER_NETWORK_LOG, "utf8")
          .split("\n")
          .filter((line) => line.trim() !== "")
          .map((line) => JSON.parse(line) as NetworkRequest)
      : [];
    const hosts = summarizeHosts([...browser, ...serverSide.requests]);
    NodeFS.writeFileSync(NodePath.join(RUN_DIR, "hosts.txt"), hosts.map((h) => `${h}\n`).join(""));
    console.log(
      `e2e: network log, launch to quit: ${browser.length} browser requests, ` +
        `${serverSide.requests.length} from ${serverSide.processes.length} server-side Node processes.`,
    );
    console.log(
      hosts.length === 0
        ? "e2e: nothing was reached besides this computer."
        : `e2e: reached besides this computer:\n  ${hosts.join("\n  ")}`,
    );
    const violations = findViolations([...browser, ...serverSide.requests], { deny: DENIED });
    if (violations.length > 0) {
      console.error(`e2e: denied hosts were contacted:\n${describeViolations(violations)}`);
      return 1;
    }
    return result.status ?? 1;
  } catch (error) {
    await cleanUp();
    console.error(`e2e: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

process.exitCode = await main();
