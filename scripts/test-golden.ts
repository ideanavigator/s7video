// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off
// Runs golden media tests: `pnpm test:golden` for all, `pnpm test:golden -- <case>` for one.
// TypeScript cases are `<case>.golden.test.ts` (run with `vp test run`); Python engine cases are
// `packages/engine/tests/golden/<case_name>_golden.py` (run with uv and pytest). Before Python or
// web cases run, the test clips are fetched or reused (`pnpm media:fetch`); `--no-fetch` skips that.
// `--python=<path>` runs the Python cases on another interpreter, such as the app's bundled
// runtime (S7V-112): a throwaway venv on top of it adds only pytest, so the engine, its wheels and
// its `.pth` come from that runtime.
// A full run (no case named) also runs the harness's own tests (`tests/golden/test_*.py`).
// Real-time goldens (REAL_TIME_GOLDENS) run last, one file at a time, each once the machine is idle
// (S7V-178, machine-idle.ts). `--idle-wait=<seconds>` sets how long they may wait in all.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { fetchTestMedia } from "./fetch-test-media.ts";
import {
  IDLE_BUSY_SHARE,
  IDLE_SAMPLE_MS,
  IDLE_WAIT_MS,
  percent,
  sampleBusyShare,
  waitForIdle,
} from "./lib/machine-idle.ts";

const ENGINE_PROJECT = "packages/engine";
const PYTHON_GOLDEN_DIR = `${ENGINE_PROJECT}/tests/golden`;

/** `engine-ping-media` → `engine_ping_media_golden.py`. */
export function pythonGoldenFile(caseName: string): string {
  return `${caseName.replaceAll("-", "_")}_golden.py`;
}

/** `engine_ping_media_golden.py` → `engine-ping-media`; `heic-to-jpeg.golden.test.ts` → `heic-to-jpeg`. */
export function caseNameOf(file: string): string {
  const base = NodePath.basename(file);
  if (base.endsWith(".golden.test.ts")) return base.slice(0, -".golden.test.ts".length);
  return base.slice(0, -"_golden.py".length).replaceAll("_", "-");
}

/**
 * Goldens that measure real-time playback in Chromium: load from outside the test drops their
 * frames, so they run alone on an idle machine (S7V-178).
 */
export const REAL_TIME_GOLDENS: ReadonlyArray<string> = [
  "multi-clip-gapless",
  "timeline-perf-1000",
  "transcript-word-sync",
];

export interface GoldenPlan {
  readonly typescript: ReadonlyArray<string>;
  /** Run after the rest, one file at a time, each once the machine is idle. */
  readonly realTime: ReadonlyArray<string>;
  readonly python: ReadonlyArray<string>;
  readonly unknownCases: ReadonlyArray<string>;
}

/** Which golden files to run for the requested cases (all of them when none is named). */
export function planGoldens(
  tracked: ReadonlyArray<string>,
  cases: ReadonlyArray<string>,
): GoldenPlan {
  const typescript = tracked.filter((file) => file.endsWith(".golden.test.ts"));
  const inGoldenDir = (file: string) => file.startsWith(`${PYTHON_GOLDEN_DIR}/`);
  const python = tracked.filter((file) => inGoldenDir(file) && file.endsWith("_golden.py"));
  const harnessTests = tracked.filter(
    (file) => inGoldenDir(file) && NodePath.basename(file).startsWith("test_"),
  );
  const wanted = (file: string) => cases.length === 0 || cases.includes(caseNameOf(file));
  const known = new Set([...typescript, ...python].map(caseNameOf));
  const realTime = (file: string) => REAL_TIME_GOLDENS.includes(caseNameOf(file));
  return {
    typescript: typescript.filter((file) => wanted(file) && !realTime(file)),
    realTime: typescript.filter((file) => wanted(file) && realTime(file)),
    python: [...(cases.length === 0 ? harnessTests : []), ...python.filter(wanted)],
    unknownCases: cases.filter((name) => !known.has(name)),
  };
}

/**
 * Python cases and the web's browser cases play clips from the test-media cache; other TypeScript
 * cases make their own inputs.
 */
export function usesTestMedia(plan: GoldenPlan): boolean {
  return (
    plan.python.length > 0 ||
    [...plan.typescript, ...plan.realTime].some((file) => file.startsWith("apps/web/"))
  );
}

export type GoldenStep =
  | { readonly kind: "typescript"; readonly files: ReadonlyArray<string> }
  | { readonly kind: "python"; readonly files: ReadonlyArray<string> }
  | { readonly kind: "real-time"; readonly file: string };

/** The other goldens together first, then each real-time golden alone. */
export function goldenSteps(plan: GoldenPlan): ReadonlyArray<GoldenStep> {
  return [
    ...(plan.typescript.length > 0
      ? [{ kind: "typescript", files: plan.typescript } as const]
      : []),
    ...(plan.python.length > 0 ? [{ kind: "python", files: plan.python } as const] : []),
    ...plan.realTime.map((file) => ({ kind: "real-time", file }) as const),
  ];
}

/** `--idle-wait=<seconds>` → ms; the default is IDLE_WAIT_MS. */
export function idleWaitOption(args: ReadonlyArray<string>): number {
  const value = args.find((arg) => arg.startsWith("--idle-wait="))?.slice("--idle-wait=".length);
  if (value === undefined) return IDLE_WAIT_MS;
  const seconds = Number(value);
  if (value === "" || !Number.isFinite(seconds) || seconds < 0) {
    throw new Error(`--idle-wait needs a number of seconds, not ${value}`);
  }
  return seconds * 1000;
}

/** One failing step fails the run; a step that could not start counts as failing. */
export function combineExitCodes(codes: ReadonlyArray<number | null>): number {
  return codes.some((code) => code !== 0) ? 1 : 0;
}

/** `--python=/abs/python3.12` → that path; relative paths are refused, since cwd is the repo. */
export function pythonOption(args: ReadonlyArray<string>): string | undefined {
  const value = args.find((arg) => arg.startsWith("--python="))?.slice("--python=".length);
  if (value !== undefined && !NodePath.isAbsolute(value)) {
    throw new Error(`--python needs an absolute path, not ${value}`);
  }
  return value;
}

function run(
  command: string,
  args: ReadonlyArray<string>,
  root: string,
  env?: NodeJS.ProcessEnv,
): number | null {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    ...(env ? { env } : {}),
  });
  if (result.error) console.error(`test:golden: could not run ${command}: ${result.error.message}`);
  return result.error ? 1 : result.status;
}

async function main(argv: ReadonlyArray<string>): Promise<number> {
  const root = NodePath.resolve(import.meta.dirname, "..");
  const args = argv.filter((arg) => arg !== "--");
  const fetch = !args.includes("--no-fetch");
  const cases = args.filter((arg) => !arg.startsWith("--"));
  const tracked = NodeChildProcess.execFileSync(
    "git",
    [
      "ls-files",
      "*.golden.test.ts",
      `${PYTHON_GOLDEN_DIR}/*_golden.py`,
      `${PYTHON_GOLDEN_DIR}/test_*.py`,
    ],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter(Boolean);
  const plan = planGoldens(tracked, cases);
  if (
    plan.unknownCases.length > 0 ||
    plan.typescript.length + plan.realTime.length + plan.python.length === 0
  ) {
    console.error(`No golden test matches ${plan.unknownCases.join(", ") || "any golden file"}.`);
    return 1;
  }
  const python = pythonOption(args);
  const idleWaitMs = idleWaitOption(args);
  // The wait budget starts at the first real-time golden and covers all of them.
  let idleDeadline: number | undefined;
  const codes: Array<number | null> = [];
  // A clip that can't be fetched fails the run here, rather than its cases skipping later.
  if (fetch && usesTestMedia(plan)) codes.push((await fetchTestMedia()) > 0 ? 1 : 0);
  for (const step of goldenSteps(plan)) {
    if (step.kind === "typescript") {
      codes.push(run("vp", ["test", "run", ...step.files], root));
    } else if (step.kind === "python" && python !== undefined) {
      codes.push(runOnInterpreter(python, step.files, root));
    } else if (step.kind === "python") {
      codes.push(
        run(
          "uv",
          ["run", "--frozen", "--project", ENGINE_PROJECT, "pytest", "-ra", ...step.files],
          root,
        ),
      );
    } else {
      idleDeadline ??= Date.now() + idleWaitMs;
      codes.push(await runRealTime(step.file, root, idleDeadline));
    }
  }
  return combineExitCodes(codes);
}

/** A busy machine fails the golden; it is never skipped or passed (S7V-178). */
async function runRealTime(file: string, root: string, deadline: number): Promise<number | null> {
  const name = caseNameOf(file);
  let loggedAt = Number.NEGATIVE_INFINITY;
  const outcome = await waitForIdle({
    sample: () => sampleBusyShare(),
    now: Date.now,
    deadline,
    onBusy: (busy, waitedMs) => {
      if (waitedMs - loggedAt < 60_000) return;
      loggedAt = waitedMs;
      console.log(
        `test:golden: ${name} waits for an idle machine: CPU ${percent(busy)} busy over ${IDLE_SAMPLE_MS / 1000} s, needs ${percent(IDLE_BUSY_SHARE)} or less (waited ${Math.round(waitedMs / 1000)} s)`,
      );
    },
  });
  if (!outcome.idle) {
    console.error(
      `test:golden: ${name} FAILED: machine too busy to judge. CPU was ${percent(outcome.busy)} busy, needs ${percent(IDLE_BUSY_SHARE)} or less; the run's idle wait ran out. Stop other heavy work and run it again.`,
    );
    return 1;
  }
  console.log(`test:golden: ${name} runs alone (CPU ${percent(outcome.busy)} busy)`);
  // Not silent: each real-time golden logs what it measured, pass or fail.
  return run("vp", ["test", "run", "--silent=false", file], root);
}

function runOnInterpreter(python: string, files: ReadonlyArray<string>, root: string): number {
  const venv = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7video-golden-venv-"));
  try {
    const requirements = NodePath.join(venv, "dev-requirements.txt");
    const steps: Array<[string, ReadonlyArray<string>]> = [
      [python, ["-m", "venv", "--without-pip", "--system-site-packages", venv]],
      [
        "uv",
        ["export", "--frozen", "--only-dev", "--no-emit-project", "--no-header", "--quiet"].concat([
          "--project",
          ENGINE_PROJECT,
          "--output-file",
          requirements,
        ]),
      ],
      [
        "uv",
        ["pip", "install", "--no-config", "--quiet", "--require-hashes", "--no-deps"].concat([
          "--python",
          NodePath.join(venv, "bin/python"),
          "--requirements",
          requirements,
        ]),
      ],
    ];
    for (const [command, stepArgs] of steps) {
      if (run(command, stepArgs, root) !== 0) return 1;
    }
    // The runtime's `.pyc` files are already built; nothing may be written beside them.
    const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1" };
    const pytest = ["-m", "pytest", "-ra", "-p", "no:cacheprovider", ...files];
    return run(NodePath.join(venv, "bin/python"), pytest, root, env) === 0 ? 0 : 1;
  } finally {
    NodeFS.rmSync(venv, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
