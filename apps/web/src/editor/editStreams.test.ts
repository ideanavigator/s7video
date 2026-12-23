// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import {
  EngineJobId,
  type EditSnapshot,
  type EngineJob,
  type ExportStatus,
  ProjectId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  acceptNewerSnapshot,
  applyJobsEvent,
  exportStatusAsksAgain,
  followExportJob,
} from "./editStreams";

const snapshot = (revision: number): EditSnapshot => ({
  revision,
  canUndo: revision > 0,
  canRedo: false,
  document: {
    version: 1,
    fps: { num: 30, den: 1 },
    canvas: { width: 1920, height: 1080 },
    media: [],
    tracks: [],
    markers: [],
    metadata: {},
  },
});

describe("editStore applies subscribed revisions in order", () => {
  const fold = (snapshots: ReadonlyArray<EditSnapshot>) => {
    let shown: EditSnapshot | null = null;
    const passed: EditSnapshot[] = [];
    for (const entry of snapshots) {
      const [next, emitted] = acceptNewerSnapshot(shown, entry);
      shown = next;
      passed.push(...emitted);
    }
    return { shown, passed };
  };

  it("passes newer revisions and ignores stale ones", () => {
    const { shown, passed } = fold([0, 2, 1, 2, 3].map(snapshot));
    expect(passed.map((entry) => entry.revision)).toEqual([0, 2, 3]);
    expect(shown?.revision).toBe(3);
  });

  it("passes a refusal notice at the shown revision, but not an older one", () => {
    const notice = (revision: number) => ({ ...snapshot(revision), notice: "Not kept." });
    expect(acceptNewerSnapshot(snapshot(3), notice(3))).toEqual([notice(3), [notice(3)]]);
    expect(acceptNewerSnapshot(snapshot(3), notice(2))).toEqual([snapshot(3), []]);
  });

  // S7V-108: "Not now" on the old-versions question changes the snapshot, not the revision.
  it("passes a same-revision snapshot that changes the old-versions question", () => {
    const asking = { ...snapshot(4), cleanup: { versions: 62, bytes: 18_000_000 } };
    const dismissed = snapshot(4);
    expect(fold([asking, dismissed]).passed).toEqual([asking, dismissed]);
    // Asked again (the count changed) at the same revision.
    const again = { ...asking, cleanup: { versions: 112, bytes: 18_000_000 } };
    expect(fold([asking, again]).passed).toEqual([asking, again]);
  });

  it("passes a same-revision snapshot that changes undo, redo or the version number", () => {
    const base = { ...snapshot(4), version: 9 };
    for (const changed of [
      { ...base, canUndo: false },
      { ...base, canRedo: true },
      { ...base, version: 10 },
    ]) {
      expect(fold([base, changed]).passed).toEqual([base, changed]);
    }
  });

  // The refusal notice shows until the next snapshot (RefusedChangeNotice), so a history choice
  // such as "Not now" also ends it: the edit on screen is still the kept one.
  it("ends a refusal notice with the next snapshot, even a same-revision history choice", () => {
    const refused = {
      ...snapshot(4),
      cleanup: { versions: 62, bytes: 18_000_000 },
      notice: "Not kept.",
    };
    const dismissed = snapshot(4);
    expect(fold([refused, dismissed]).shown).toEqual(dismissed);
  });

  it("drops a same-revision repeat that changes nothing shown", () => {
    const asking = { ...snapshot(4), cleanup: { versions: 62, bytes: 18_000_000 } };
    expect(fold([asking, { ...asking }]).passed).toEqual([asking]);
  });

  it("still drops an older snapshot, even one that changes the question", () => {
    const shown = snapshot(5);
    const older = { ...snapshot(4), cleanup: { versions: 62, bytes: 18_000_000 } };
    expect(acceptNewerSnapshot(shown, older)).toEqual([shown, []]);
  });
});

describe("applyJobsEvent", () => {
  const job = (id: string, progress: number): EngineJob => ({
    id: EngineJobId.make(id),
    kind: "export",
    progress,
    stage: null,
    state: "running",
  });

  it("replaces jobs on a snapshot and updates one job on an update", () => {
    const first = applyJobsEvent(new Map(), { type: "snapshot", jobs: [job("a", 0)] });
    const second = applyJobsEvent(first, { type: "updated", job: job("a", 0.5) });
    const third = applyJobsEvent(second, { type: "updated", job: job("b", 0.1) });
    expect(first.get("a")?.progress).toBe(0);
    expect(third.get("a")?.progress).toBe(0.5);
    expect([...third.keys()]).toEqual(["a", "b"]);
    expect(applyJobsEvent(third, { type: "snapshot", jobs: [] }).size).toBe(0);
  });
});

describe("followExportJob", () => {
  const job = (id: string, overrides: Partial<EngineJob> = {}): EngineJob => ({
    id: EngineJobId.make(id),
    kind: "export",
    progress: 0.2,
    stage: null,
    state: "running",
    projectId: "project-1" as EngineJob["projectId"],
    ...overrides,
  });
  const jobsOf = (...entries: ReadonlyArray<EngineJob>) =>
    new Map(entries.map((entry) => [entry.id as string, entry]));
  const jobs = jobsOf(
    job("other-project", { projectId: "project-2" as EngineJob["projectId"] }),
    job("transcribe", { kind: "transcribe" }),
    job("done", { state: "succeeded" }),
    job("running"),
  );

  it("follows the export this panel started, before and after it is listed", () => {
    expect(followExportJob(jobsOf(job("started")), "project-1", "started", null).job?.id).toBe(
      "started",
    );
    expect(followExportJob(jobs, "project-1", "not-yet-listed", null).job).toBeNull();
  });

  it("finds this project's running export after the panel remounts", () => {
    expect(followExportJob(jobs, "project-1", null, null)).toMatchObject({
      job: { id: "running" },
      adoptedJobId: "running",
    });
    expect(followExportJob(jobs, "project-3", null, null).job).toBeNull();
  });

  it("keeps following an export picked up after a remount to its end", () => {
    const { adoptedJobId } = followExportJob(jobs, "project-1", null, null);
    expect(adoptedJobId).toBe("running");
    for (const state of ["succeeded", "failed", "cancelled"] as const) {
      const ended = new Map(jobs).set("running", job("running", { state }));
      expect(followExportJob(ended, "project-1", null, adoptedJobId)).toMatchObject({
        job: { id: "running", state },
        adoptedJobId: "running",
      });
    }
  });

  it("moves to a newly running export once the followed one has ended", () => {
    const ended = jobsOf(job("first", { state: "succeeded" }), job("second"));
    // Adopted earlier, or started here: either way the new export takes over.
    expect(followExportJob(ended, "project-1", null, "first")).toMatchObject({
      job: { id: "second" },
      adoptedJobId: "second",
    });
    expect(followExportJob(ended, "project-1", "first", null)).toMatchObject({
      job: { id: "second" },
      adoptedJobId: "second",
    });
    // A running followed export is never replaced.
    const both = jobsOf(job("first"), job("second"));
    expect(followExportJob(both, "project-1", "first", null).job?.id).toBe("first");
  });
});

// S7V-101: a finished job whose status still says running is asked again, until it doesn't.
describe("exportStatusAsksAgain", () => {
  const status = (state: ExportStatus["state"]): ExportStatus => ({
    jobId: EngineJobId.make("job-1"),
    projectId: ProjectId.make("project-1"),
    path: "exports/reel.mp4",
    state,
  });

  it("asks again while the answer says running, and stops once it says succeeded", () => {
    expect(exportStatusAsksAgain(AsyncResult.success(status("running")))).toBe(true);
    expect(exportStatusAsksAgain(AsyncResult.success(status("running"), { waiting: true }))).toBe(
      false,
    );
    expect(exportStatusAsksAgain(AsyncResult.success(status("succeeded")))).toBe(false);
    expect(exportStatusAsksAgain(AsyncResult.success(status("failed")))).toBe(false);
    expect(exportStatusAsksAgain(AsyncResult.success(null))).toBe(false);
  });

  it("stops on a failed request, even after a running answer", () => {
    const failed = AsyncResult.failure<ExportStatus | null, Error>(
      Cause.fail(new Error("offline")),
    );
    expect(exportStatusAsksAgain(failed)).toBe(false);
    const afterRunning = AsyncResult.failure<ExportStatus | null, Error>(
      Cause.fail(new Error("offline")),
      { previousSuccess: Option.some(AsyncResult.success(status("running"))) },
    );
    expect(exportStatusAsksAgain(afterRunning)).toBe(false);
    expect(exportStatusAsksAgain(AsyncResult.initial())).toBe(false);
  });
});
