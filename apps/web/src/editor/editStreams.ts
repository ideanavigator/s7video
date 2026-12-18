// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** Folds for the Editor's streams (S7V-029): edit snapshots and engine jobs. */
import type { EditSnapshot, EngineJob, EngineJobsEvent, ExportStatus } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

/** Whether two snapshots at one revision show the same besides the edit, which the revision fixes. */
const showsTheSame = (a: EditSnapshot, b: EditSnapshot) =>
  a.canUndo === b.canUndo &&
  a.canRedo === b.canRedo &&
  a.version === b.version &&
  a.cleanup?.versions === b.cleanup?.versions &&
  a.cleanup?.bytes === b.cleanup?.bytes;

/**
 * Drops a snapshot older than the one shown, so a late reply never rolls the edit back. At the
 * shown revision it passes a refusal notice (S7V-054), and a change the revision does not count,
 * such as "Not now" on the old-versions question (S7V-108); an identical repeat is dropped.
 */
export function acceptNewerSnapshot(
  shown: EditSnapshot | null,
  snapshot: EditSnapshot,
): readonly [EditSnapshot | null, ReadonlyArray<EditSnapshot>] {
  const passes =
    shown === null ||
    snapshot.revision > shown.revision ||
    (snapshot.revision === shown.revision &&
      (snapshot.notice !== undefined || !showsTheSame(snapshot, shown)));
  return passes ? [snapshot, [snapshot]] : [shown, []];
}

/** Folds the jobs stream into the current jobs by id. */
export function applyJobsEvent(
  jobs: ReadonlyMap<string, EngineJob>,
  event: EngineJobsEvent,
): ReadonlyMap<string, EngineJob> {
  if (event.type === "snapshot") return new Map(event.jobs.map((job) => [job.id, job]));
  return new Map(jobs).set(event.job.id, event.job);
}

function runningExportOf(
  jobs: ReadonlyMap<string, EngineJob>,
  projectId: string,
  except: string | null,
): EngineJob | null {
  for (const job of jobs.values()) {
    if (job.kind !== "export" || job.projectId !== projectId || job.id === except) continue;
    if (job.state === "running") return job;
  }
  return null;
}

export interface FollowedExport {
  readonly job: EngineJob | null;
  /** An export this panel did not start but follows, by id, so its outcome stays on screen. */
  readonly adoptedJobId: string | null;
}

/**
 * The export to show: one adopted earlier, else the one started here, else a running export of
 * this project. The followed export stays on screen with its outcome after it ends, until another
 * export of the project starts (from the agent or another window), which is then adopted.
 */
export function followExportJob(
  jobs: ReadonlyMap<string, EngineJob>,
  projectId: string,
  startedJobId: string | null,
  adoptedJobId: string | null,
): FollowedExport {
  const followedId = adoptedJobId ?? startedJobId;
  const followed = followedId === null ? null : (jobs.get(followedId) ?? null);
  if (followedId !== null && (followed === null || followed.state === "running")) {
    // Running, or started here and not in the jobs stream yet.
    return { job: followed, adoptedJobId };
  }
  const next = runningExportOf(jobs, projectId, followedId);
  if (next !== null) return { job: next, adoptedJobId: next.id };
  return { job: followed, adoptedJobId };
}

/**
 * Whether to ask `export.status` again for a job that has ended (S7V-101): only while its answer
 * still says running. A final status, null (an export this server did not start), a failed
 * request or a request in flight stops it.
 */
export function exportStatusAsksAgain(
  result: AsyncResult.AsyncResult<ExportStatus | null, unknown>,
): boolean {
  return (
    AsyncResult.isSuccess(result) &&
    !result.waiting &&
    result.value !== null &&
    result.value.state === "running"
  );
}
