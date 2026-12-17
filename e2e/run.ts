// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off - Test runner script; no Effect runtime.
// `pnpm e2e [-- <spec or Playwright args>]` (S7V-019): starts the web build on a throwaway home
// with a synthetic project, runs Playwright's headless Chromium against it, stops the server by
// the process group it spawned, then checks the network logs from launch to quit.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  headlessShellFolder,
  playwrightBrowsersPath,
  playwrightPackageDir,
} from "../scripts/lib/playwright-browsers.ts";
import {
  DENIED,
  describeViolations,
  findViolations,
  hasServerProcess,
  type NetworkRequest,
  readServerLog,
  summarizeHosts,
} from "./support/networkLog.ts";
import { BROWSER_NETWORK_LOG, E2E_ENV, ROOT, RUN_DIR } from "./support/paths.ts";
import { checkGitCommands, readGitTraces } from "./support/gitTrace.ts";
import {
  claimRun,
  readServerManifests,
  type RunningServer,
  startServer,
  stopRegisteredServers,
} from "./support/server.ts";

const E2E_PACKAGE_JSON = NodePath.join(import.meta.dirname, "package.json");
/** How long Playwright gets to finish its own teardown after a signal. */
const PLAYWRIGHT_EXIT_MS = 30_000;
const SIGNAL_CODES: Partial<Record<NodeJS.Signals, number>> = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };

function readJsonLines(file: string): ReadonlyArray<NetworkRequest> {
  if (!NodeFS.existsSync(file)) return [];
  return NodeFS.readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as NetworkRequest);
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

  let release: () => void;
  try {
    release = claimRun();
  } catch (error) {
    console.error(`e2e: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  try {
    return await run(browsers);
  } finally {
    release();
  }
}

async function run(browsers: string): Promise<number> {
  // Servers a cancelled earlier run could not stop are still registered in the run folder.
  await stopRegisteredServers();
  NodeFS.rmSync(RUN_DIR, { recursive: true, force: true });
  NodeFS.mkdirSync(RUN_DIR, { recursive: true });

  let server: RunningServer | undefined;
  let playwright: NodeChildProcess.ChildProcess | undefined;
  let cleaning: Promise<void> | undefined;
  const cleanUp = () => {
    cleaning ??= (async () => {
      await server?.stop();
      // Servers that specs started on fresh homes (`useFreshHome`), if a worker could not stop them.
      await stopRegisteredServers();
    })();
    return cleaning;
  };
  const onSignal = (signal: NodeJS.Signals) => {
    console.error(`e2e: ${signal}, stopping Playwright and the servers.`);
    const child = playwright;
    const exited =
      child === undefined || child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            child.once("exit", () => resolve());
            // Playwright runs in its own process group, so it hears each signal once, from here.
            child.kill(signal);
            setTimeout(() => {
              child.kill("SIGKILL");
              resolve();
            }, PLAYWRIGHT_EXIT_MS).unref();
          });
    void exited.then(cleanUp).finally(() => process.exit(128 + (SIGNAL_CODES[signal] ?? 15)));
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, onSignal);

  let status: number;
  try {
    console.log("e2e: starting the web build on a throwaway home with a synthetic project");
    server = await startServer("shared");
    console.log(`e2e: server ready at ${server.baseUrl} (pid ${server.pid}, home ${server.home})`);

    const cli = NodePath.join(playwrightPackageDir(E2E_PACKAGE_JSON, "playwright"), "cli.js");
    playwright = NodeChildProcess.spawn(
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
        detached: true,
        stdio: ["ignore", "inherit", "inherit"],
        env: {
          ...process.env,
          PLAYWRIGHT_BROWSERS_PATH: browsers,
          // Playwright 1.60's loader trips Node 26's module.register() deprecation on every worker.
          NODE_OPTIONS: [process.env.NODE_OPTIONS, "--disable-warning=DEP0205"]
            .filter(Boolean)
            .join(" "),
          [E2E_ENV.baseUrl]: server.baseUrl,
          [E2E_ENV.token]: server.token,
          [E2E_ENV.networkLog]: server.networkLog,
          [E2E_ENV.home]: server.home,
          [E2E_ENV.project]: server.project,
        },
      },
    );
    const child = playwright;
    status = await new Promise<number>((resolve) => {
      child.once("error", () => resolve(1));
      child.once("exit", (code) => resolve(code ?? 1));
    });
  } catch (error) {
    console.error(`e2e: ${error instanceof Error ? error.message : String(error)}`);
    status = 1;
  }
  await cleanUp();
  return Math.max(status, report());
}

/** This checkout, its shared `.git` and the main worktree beside it, by real path. */
function checkoutFolders(): ReadonlyArray<string> {
  const common = NodePath.resolve(
    ROOT,
    NodeChildProcess.execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim(),
  );
  const folders = [ROOT, common];
  if (NodePath.basename(common) === ".git") folders.push(NodePath.dirname(common));
  return [...new Set(folders.map((folder) => NodeFS.realpathSync(folder)))];
}

/**
 * Prints what the network logs recorded from launch to quit and checks them, and checks from each
 * server's git trace that its git commands ran in its synthetic project and never in this
 * checkout. Returns 1 on any failure.
 */
function report(): number {
  let failed = 0;
  const manifests = readServerManifests();
  const server = manifests.map((m) => ({ file: m.networkLog, ...readServerLog(m.networkLog) }));
  for (const log of server) {
    if (!hasServerProcess(log.processes)) {
      console.error(`e2e: ${NodePath.relative(ROOT, log.file)} has no app server process.`);
      failed = 1;
    }
  }
  if (server.length === 0) {
    console.error("e2e: no server was started.");
    failed = 1;
  }
  const serverRequests = server.flatMap((log) => log.requests);
  const processes = server.reduce((count, log) => count + log.processes.length, 0);
  const browser = readJsonLines(BROWSER_NETWORK_LOG);
  const all = [...browser, ...serverRequests];
  const hosts = summarizeHosts(all);
  NodeFS.writeFileSync(NodePath.join(RUN_DIR, "hosts.txt"), hosts.map((h) => `${h}\n`).join(""));
  console.log(
    `e2e: network log, launch to quit: ${browser.length} requests from the test browser and ` +
      `${serverRequests.length} from ${processes} Node processes on the server side ` +
      `(${server.length} server${server.length === 1 ? "" : "s"}).`,
  );
  console.log(
    hosts.length === 0
      ? "e2e: none of the recorded requests went beyond this computer."
      : `e2e: recorded requests beyond this computer:\n  ${hosts.join("\n  ")}`,
  );
  console.log(
    "e2e: not recorded: network requests of programs the server starts that are not Node " +
      "(git, ffmpeg, agent CLIs).",
  );
  const violations = findViolations(all, { deny: DENIED });
  if (violations.length > 0) {
    console.error(`e2e: denied hosts were contacted:\n${describeViolations(violations)}`);
    failed = 1;
  }

  const forbidden = checkoutFolders();
  let gitCommands = 0;
  for (const manifest of manifests) {
    const commands = readGitTraces(manifest.gitTrace);
    gitCommands += commands.length;
    const { inProject, touched } = checkGitCommands(commands, {
      project: manifest.project,
      forbidden,
    });
    if (inProject === 0) {
      console.error(
        `e2e: server "${manifest.label}" ran no git command in its synthetic project ` +
          `(${NodePath.relative(ROOT, manifest.gitTrace)}): the git check saw nothing.`,
      );
      failed = 1;
    }
    if (touched.length > 0) {
      const shown = touched.slice(0, 10).map((command) => `  ${command.argv.join(" ")}`);
      console.error(
        `e2e: server "${manifest.label}" ran ${touched.length} git commands in this checkout:\n` +
          shown.join("\n"),
      );
      failed = 1;
    }
  }
  console.log(
    `e2e: git trace: ${gitCommands} git commands from ${manifests.length} ` +
      `server${manifests.length === 1 ? "" : "s"}; none may use ${forbidden.join(" or ")}.`,
  );
  return failed;
}

process.exitCode = await main();
