// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off globalDate:off preferSchemaOverJson:off - Test harness; no Effect runtime.
// Starts and stops the web build for E2E runs (S7V-019). Every server gets a new throwaway home
// with a synthetic git project inside it, so a run never opens or writes to this checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

import { assertInside, assertThrowawayHome } from "./homeGuard.ts";
import { E2E_ENV, ROOT, RUN_DIR, TEST_RESULTS } from "./paths.ts";

const STARTUP_TIMEOUT_MS = 180_000;
const STOP_TIMEOUT_MS = 15_000;
const EXIT_WAIT_MS = 5_000;
const HOOK = NodeURL.pathToFileURL(NodePath.join(import.meta.dirname, "networkLogHook.mjs"));
/** One file per running server, written at spawn, so a cancelled run can still stop it. */
const REGISTRY_DIR = NodePath.join(RUN_DIR, "servers");

/** A web build started for E2E specs. */
export interface E2eServer {
  readonly baseUrl: string;
  readonly token: string;
  /** JSONL network log of the server's Node processes. */
  readonly networkLog: string;
  readonly home: string;
  /** The synthetic git project the app opens; always inside `home`. */
  readonly project: string;
}

export interface RunningServer extends E2eServer {
  readonly pid: number;
  /** Stops the server's process group and its descendants, then removes the home. */
  readonly stop: () => Promise<void>;
}

/** A process as it was seen: a PID alone may be reused once the process is gone. */
interface ProcessIdentity {
  readonly pid: number;
  readonly started: string;
}

interface Registration extends ProcessIdentity {
  readonly home: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** When the process started, as `ps` shows it; undefined once it is gone. */
function startedAt(pid: number): string | undefined {
  try {
    const out = NodeChildProcess.execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.trim() || undefined;
  } catch {
    return undefined;
  }
}

function isSame(process: ProcessIdentity): boolean {
  return startedAt(process.pid) === process.started;
}

function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Processes below `root`, for the few the server starts in process groups of their own. */
function descendants(root: number): ReadonlyArray<ProcessIdentity> {
  const table = NodeChildProcess.execFileSync("ps", ["-axo", "pid=,ppid=,lstart="], {
    encoding: "utf8",
  });
  const children = new Map<number, ProcessIdentity[]>();
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (match === null) continue;
    const ppid = Number(match[2]);
    const child = { pid: Number(match[1]), started: match[3] ?? "" };
    children.set(ppid, [...(children.get(ppid) ?? []), child]);
  }
  const found: ProcessIdentity[] = [];
  const queue = [root];
  while (queue.length > 0) {
    for (const child of children.get(queue.shift() ?? -1) ?? []) {
      found.push(child);
      queue.push(child.pid);
    }
  }
  return found;
}

async function waitUntil(done: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() >= deadline) return false;
    await sleep(100);
  }
  return true;
}

function signal(target: number, name: NodeJS.Signals): void {
  try {
    process.kill(target, name);
  } catch {
    // Already gone.
  }
}

/**
 * Stops a server started here: its process group (the PID captured at spawn), then any
 * descendant in a group of its own that is still the same process it was before the stop.
 * Never by name. Returns once all of them have exited.
 */
async function stopTree(leader: ProcessIdentity): Promise<void> {
  // A live leader that started at another time is a stranger that reused the PID.
  const leaderStarted = startedAt(leader.pid);
  if (leaderStarted !== undefined && leaderStarted !== leader.started) return;
  const tree = leaderStarted === undefined ? [] : descendants(leader.pid);
  if (groupAlive(leader.pid)) {
    signal(-leader.pid, "SIGTERM");
    if (!(await waitUntil(() => !groupAlive(leader.pid), STOP_TIMEOUT_MS))) {
      signal(-leader.pid, "SIGKILL");
      await waitUntil(() => !groupAlive(leader.pid), EXIT_WAIT_MS);
    }
  }
  const left = () => tree.filter(isSame);
  for (const child of left()) signal(child.pid, "SIGTERM");
  if (!(await waitUntil(() => left().length === 0, EXIT_WAIT_MS))) {
    for (const child of left()) signal(child.pid, "SIGKILL");
    await waitUntil(() => left().length === 0, EXIT_WAIT_MS);
  }
}

function register(entry: Registration): string {
  NodeFS.mkdirSync(REGISTRY_DIR, { recursive: true });
  const file = NodePath.join(REGISTRY_DIR, `${entry.pid}.json`);
  NodeFS.writeFileSync(file, `${JSON.stringify(entry)}\n`);
  return file;
}

function removeHome(home: string): void {
  assertThrowawayHome(home, { userHome: NodeOS.homedir(), tempRoot: NodeOS.tmpdir() });
  NodeFS.rmSync(home, { recursive: true, force: true });
}

const RUN_LOCK = NodePath.join(TEST_RESULTS, "e2e-run.json");

/**
 * Claims this checkout for one `pnpm e2e` at a time: a second run would stop the first one's
 * servers and clear its logs. Throws while another runner (PID and start time) is alive; a lock
 * left by a runner that is gone is taken over. Returns the release function.
 */
export function claimRun(): () => void {
  const me: ProcessIdentity = { pid: process.pid, started: startedAt(process.pid) ?? "" };
  NodeFS.mkdirSync(TEST_RESULTS, { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    try {
      NodeFS.writeFileSync(RUN_LOCK, `${JSON.stringify(me)}\n`, { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt > 0) throw error;
      let other: ProcessIdentity | undefined;
      try {
        other = JSON.parse(NodeFS.readFileSync(RUN_LOCK, "utf8")) as ProcessIdentity;
      } catch {
        other = undefined; // Half written or unreadable: treat as stale.
      }
      if (other !== undefined && isSame(other)) {
        throw new Error(
          `another \`pnpm e2e\` (pid ${other.pid}) is running in this checkout. ` +
            "Wait for it to finish, or stop it with Ctrl-C in its terminal.",
          { cause: error },
        );
      }
      NodeFS.rmSync(RUN_LOCK, { force: true });
    }
  }
  const release = () => {
    try {
      const holder = JSON.parse(NodeFS.readFileSync(RUN_LOCK, "utf8")) as ProcessIdentity;
      if (holder.pid === me.pid) NodeFS.rmSync(RUN_LOCK, { force: true });
    } catch {
      // Already released.
    }
  };
  // Also on `process.exit()` from a signal handler, where no `finally` runs.
  process.once("exit", release);
  return release;
}

/** Stops every server still registered (a cancelled run, a crashed worker) and removes its home. */
export async function stopRegisteredServers(): Promise<void> {
  if (!NodeFS.existsSync(REGISTRY_DIR)) return;
  for (const name of NodeFS.readdirSync(REGISTRY_DIR)) {
    const file = NodePath.join(REGISTRY_DIR, name);
    try {
      const entry = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Registration;
      await stopTree(entry);
      removeHome(entry.home);
    } catch (error) {
      console.error(`e2e: could not clean up ${name}: ${String(error)}`);
    }
    NodeFS.rmSync(file, { force: true });
  }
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

/** Where a server's network log and git trace go; `run.ts` checks both after the run. */
export interface ServerLogs {
  readonly label: string;
  readonly networkLog: string;
  /** Folder of `GIT_TRACE2_EVENT` files, one per git command the server ran. */
  readonly gitTrace: string;
  /** The synthetic project, by real path (as git names it). */
  readonly project: string;
}

/** `test-results/e2e/server-<label>.json`, one per server started in this run. */
export function readServerManifests(): ReadonlyArray<ServerLogs> {
  return NodeFS.readdirSync(RUN_DIR)
    .filter((name) => /^server-.+\.json$/.test(name))
    .map(
      (name) => JSON.parse(NodeFS.readFileSync(NodePath.join(RUN_DIR, name), "utf8")) as ServerLogs,
    );
}

function serverEnv(logs: Pick<ServerLogs, "networkLog" | "gitTrace">): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${HOOK.href}`].filter(Boolean).join(" "),
    S7VIDEO_E2E_NETWORK_LOG: logs.networkLog,
    // Only the server's git commands are traced; the harness's own stay out of the check.
    GIT_TRACE2_EVENT: logs.gitTrace,
    // The app opens the synthetic project below, never the folder the server runs in.
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
  };
  // Dev is single-origin (AGENTS.md); these would bake localhost into the bundle.
  delete env.VITE_HTTP_URL;
  delete env.VITE_WS_URL;
  delete env.S7VIDEO_HOME;
  // A server started from a Playwright worker must not inherit the shared server's details.
  for (const name of Object.values(E2E_ENV)) if (name !== E2E_ENV.networkLog) delete env[name];
  return env;
}

/** Another synthetic project for a fresh home: its folder under `projects/` and its title. */
export interface ExtraProject {
  readonly folder: string;
  readonly title: string;
}

export const MAIN_PROJECT: ExtraProject = { folder: "e2e-project", title: "E2E project" };

/**
 * A new git repository with one commit and no remote, inside the home, added as an app project
 * (offline, before the server starts). Checkpoints of test turns land in its `.git`.
 */
function createProject(
  home: string,
  logs: Pick<ServerLogs, "networkLog" | "gitTrace">,
  { folder, title }: ExtraProject = MAIN_PROJECT,
): string {
  NodeFS.mkdirSync(NodePath.join(home, "projects", folder), { recursive: true });
  const project = NodeFS.realpathSync(NodePath.join(home, "projects", folder));
  assertInside(project, home);
  NodeFS.writeFileSync(NodePath.join(project, "README.md"), `# ${title}\n`);
  const git = (...args: ReadonlyArray<string>) =>
    NodeChildProcess.execFileSync(
      "git",
      [
        "-c",
        "user.name=s7video e2e",
        "-c",
        "user.email=e2e@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: project, stdio: "ignore" },
    );
  git("init", "-q", "-b", "main");
  git("add", "README.md");
  git("commit", "-q", "-m", title);
  NodeChildProcess.execFileSync(
    process.execPath,
    ["apps/server/src/bin.ts", "project", "add", project, "--base-dir", home, "--title", title],
    { cwd: ROOT, env: serverEnv(logs), stdio: "ignore" },
  );
  return project;
}

/**
 * Starts `dev-runner dev` on a new throwaway home with a per-server sign-in token. `label` names
 * its logs in `test-results/e2e/`; `projects` are added after the main synthetic project.
 */
export async function startServer(
  label: string,
  options: { readonly projects?: ReadonlyArray<ExtraProject> } = {},
): Promise<RunningServer> {
  NodeFS.mkdirSync(RUN_DIR, { recursive: true });
  const networkLog = NodePath.join(RUN_DIR, `network-server-${label}.jsonl`);
  const gitTrace = NodePath.join(RUN_DIR, `git-trace-${label}`);
  const serverLog = NodePath.join(RUN_DIR, `server-${label}.log`);
  NodeFS.mkdirSync(gitTrace, { recursive: true });
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7video-e2e-"));
  assertThrowawayHome(home, { userHome: NodeOS.homedir(), tempRoot: NodeOS.tmpdir() });
  let project: string;
  try {
    seedSettings(home);
    project = createProject(home, { networkLog, gitTrace });
    for (const extra of options.projects ?? [])
      createProject(home, { networkLog, gitTrace }, extra);
  } catch (error) {
    removeHome(home);
    throw error;
  }
  const manifest: ServerLogs = { label, networkLog, gitTrace, project };
  NodeFS.writeFileSync(
    NodePath.join(RUN_DIR, `server-${label}.json`),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  const token = NodeCrypto.randomBytes(32).toString("hex");
  const child = NodeChildProcess.spawn(
    process.execPath,
    ["scripts/dev-runner.ts", "dev", "--no-seed", "--home-dir", home],
    {
      cwd: ROOT,
      // A per-server token, so the developer's shared `.env` token never reaches the test browser.
      env: { ...serverEnv({ networkLog, gitTrace }), T3CODE_DEV_AUTH_TOKEN: token },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const pid = child.pid;
  if (pid === undefined) {
    removeHome(home);
    throw new Error("Could not start the dev server.");
  }
  const leader = { pid, started: startedAt(pid) ?? "" };
  const registration = register({ ...leader, home });
  let stopped: Promise<void> | undefined;
  const stop = () => {
    stopped ??= stopTree(leader).then(() => {
      removeHome(home);
      NodeFS.rmSync(registration, { force: true });
    });
    return stopped;
  };

  const log = NodeFS.createWriteStream(serverLog);
  try {
    const baseUrl = await new Promise<string>((resolve, reject) => {
      let webPort: string | undefined;
      const timer = setTimeout(() => {
        reject(new Error(`The dev server was not ready after ${STARTUP_TIMEOUT_MS / 1000} s.`));
      }, STARTUP_TIMEOUT_MS);
      const onLine = (raw: string) => {
        const line = raw.replaceAll(token, "<e2e-token>");
        log.write(`${line}\n`);
        webPort ??= /\[dev-runner\].*\bwebPort=(\d+)/.exec(line)?.[1];
        if (webPort !== undefined && /\bpairingUrl: /.test(line)) {
          clearTimeout(timer);
          resolve(`http://localhost:${webPort}`);
        }
      };
      NodeReadline.createInterface({ input: child.stdout }).on("line", onLine);
      NodeReadline.createInterface({ input: child.stderr }).on("line", onLine);
      child.on("exit", (code, signalName) => {
        clearTimeout(timer);
        reject(new Error(`The dev server exited (${code ?? signalName}).`));
      });
    });
    return { baseUrl, token, networkLog, home, project, pid, stop };
  } catch (error) {
    await stop();
    const where = NodePath.relative(ROOT, serverLog);
    throw new Error(`${error instanceof Error ? error.message : String(error)} Log: ${where}`, {
      cause: error,
    });
  }
}
