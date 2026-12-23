// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import {
  caseNameOf,
  combineExitCodes,
  goldenSteps,
  idleWaitOption,
  planGoldens,
  pythonGoldenFile,
  pythonOption,
  REAL_TIME_GOLDENS,
  usesTestMedia,
} from "./test-golden.ts";

const TRACKED = [
  "apps/desktop/src/ipc/methods/heic-to-jpeg.golden.test.ts",
  "packages/engine/tests/golden/engine_ping_media_golden.py",
  "packages/engine/tests/golden/test_harness.py",
];

const GAPLESS = "apps/web/src/components/editor/multi-clip-gapless.golden.test.ts";
const PERF = "apps/web/src/components/editor/timeline/timeline-perf-1000.golden.test.ts";
const BURN_IN = "apps/web/src/components/editor/comment-still-burn-in.golden.test.ts";

describe("test-golden", () => {
  it("--python names an absolute interpreter for the Python cases (S7V-112)", () => {
    expect(pythonOption(["export-captions-talking-head"])).toBeUndefined();
    expect(pythonOption(["--python=/tmp/app/Resources/python/bin/python3.12", "x"])).toBe(
      "/tmp/app/Resources/python/bin/python3.12",
    );
    expect(() => pythonOption(["--python=python3"])).toThrow("absolute path");
  });

  it("test-golden maps kebab case to python file", () => {
    expect(pythonGoldenFile("engine-ping-media")).toBe("engine_ping_media_golden.py");
    expect(caseNameOf("packages/engine/tests/golden/engine_ping_media_golden.py")).toBe(
      "engine-ping-media",
    );
    expect(caseNameOf("a/heic-to-jpeg.golden.test.ts")).toBe("heic-to-jpeg");
  });

  it("runs every TypeScript and Python golden, and the harness tests, when no case is named", () => {
    expect(planGoldens(TRACKED, [])).toEqual({
      typescript: [TRACKED[0]],
      realTime: [],
      python: [TRACKED[2], TRACKED[1]],
      unknownCases: [],
    });
  });

  it("runs only the named case, and reports unknown ones", () => {
    expect(planGoldens(TRACKED, ["engine-ping-media"])).toEqual({
      typescript: [],
      realTime: [],
      python: [TRACKED[1]],
      unknownCases: [],
    });
    expect(planGoldens(TRACKED, ["heic-to-jpeg", "nope"]).unknownCases).toEqual(["nope"]);
  });

  it("fetches test media for Python and web cases only", () => {
    const plan = (typescript: ReadonlyArray<string>, python: ReadonlyArray<string> = []) => ({
      typescript,
      realTime: [],
      python,
      unknownCases: [],
    });
    expect(usesTestMedia(plan([], ["packages/engine/tests/golden/a_golden.py"]))).toBe(true);
    expect(
      usesTestMedia(plan(["apps/web/src/components/editor/transcript-word-sync.golden.test.ts"])),
    ).toBe(true);
    expect(usesTestMedia(plan(["apps/server/src/edit/EditHistoryMedia.golden.test.ts"]))).toBe(
      false,
    );
  });

  it("runs the real-time goldens last, one file at a time, after the others (S7V-178)", () => {
    const plan = planGoldens([PERF, ...TRACKED, GAPLESS, BURN_IN], []);
    expect(plan.typescript).toEqual([TRACKED[0], BURN_IN]);
    expect(plan.realTime).toEqual([PERF, GAPLESS]);
    expect(goldenSteps(plan)).toEqual([
      { kind: "typescript", files: [TRACKED[0], BURN_IN] },
      { kind: "python", files: [TRACKED[2], TRACKED[1]] },
      { kind: "real-time", file: PERF },
      { kind: "real-time", file: GAPLESS },
    ]);
    expect(goldenSteps(planGoldens([PERF, GAPLESS], ["multi-clip-gapless"]))).toEqual([
      { kind: "real-time", file: GAPLESS },
    ]);
    expect(usesTestMedia(planGoldens([GAPLESS], []))).toBe(true);
  });

  it("names only real-time goldens that exist", () => {
    for (const name of REAL_TIME_GOLDENS) {
      expect(
        planGoldens(
          [GAPLESS, PERF, "apps/web/src/components/editor/transcript-word-sync.golden.test.ts"],
          [name],
        ).unknownCases,
      ).toEqual([]);
    }
  });

  it("--idle-wait sets the real-time goldens' wait for an idle machine, in seconds", () => {
    expect(idleWaitOption([])).toBe(600_000);
    expect(idleWaitOption(["--idle-wait=30"])).toBe(30_000);
    expect(idleWaitOption(["--idle-wait=0"])).toBe(0);
    expect(() => idleWaitOption(["--idle-wait=soon"])).toThrow("number of seconds");
    expect(() => idleWaitOption(["--idle-wait=-1"])).toThrow("number of seconds");
  });

  it("fails the run when any step fails or could not start", () => {
    expect(combineExitCodes([0, 0])).toBe(0);
    expect(combineExitCodes([0, 1])).toBe(1);
    expect(combineExitCodes([null, 0])).toBe(1);
  });
});
