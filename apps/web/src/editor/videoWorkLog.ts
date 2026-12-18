// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The chat's activity in a video project, in editing words (S7V-103): a turn's fold row names the
 * changes its versions made and the length change; tool groups count edits, not files or commands;
 * each video tool row that made a version links to it.
 */
import type { EditRational, EditVersion, ThreadId } from "@t3tools/contracts";

import type { WorkLogEntry } from "../session-logic";
import { isVideoToolName } from "./videoTools";

export interface VideoWorkLog {
  /** The versions this chat's replies made, oldest first, by reply. */
  readonly versionsByRunId: ReadonlyMap<string, ReadonlyArray<EditVersion>>;
  /** The edit's frame rate, for length changes; null before the edit loads. */
  readonly fps: EditRational | null;
}

export function buildVideoWorkLog(
  versions: ReadonlyArray<EditVersion>,
  threadId: ThreadId | null,
  fps: EditRational | null,
): VideoWorkLog {
  const versionsByRunId = new Map<string, EditVersion[]>();
  for (const version of [...versions].sort((left, right) => left.n - right.n)) {
    if (version.runId === undefined || version.threadId !== threadId) continue;
    const list = versionsByRunId.get(version.runId);
    if (list) list.push(version);
    else versionsByRunId.set(version.runId, [version]);
  }
  return { versionsByRunId, fps };
}

/** Same content, same answer: keeps the timeline's rows from being derived again. */
export function sameVideoWorkLog(left: VideoWorkLog | null, right: VideoWorkLog | null) {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.fps?.num !== right.fps?.num || left.fps?.den !== right.fps?.den) return false;
  if (left.versionsByRunId.size !== right.versionsByRunId.size) return false;
  for (const [runId, versions] of left.versionsByRunId) {
    const other = right.versionsByRunId.get(runId);
    if (other === undefined || other.length !== versions.length) return false;
    for (const [index, version] of versions.entries()) {
      const next = other[index]!;
      if (
        version.n !== next.n ||
        version.frames !== next.frames ||
        version.framesBefore !== next.framesBefore ||
        version.changes.join("\n") !== next.changes.join("\n")
      ) {
        return false;
      }
    }
  }
  return true;
}

const lowerFirst = (line: string) => line.charAt(0).toLowerCase() + line.slice(1);

/** "0.7 s" under ten seconds, "14 s" under a minute, then "1 min 5 s". */
export function formatVideoSeconds(seconds: number): string {
  if (seconds < 9.95) return `${(Math.round(seconds * 10) / 10).toFixed(1).replace(/\.0$/u, "")} s`;
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

/** "14 s shorter" or "3 s longer"; null when the length is unknown or didn't change. */
export function lengthChangeLabel(
  versions: ReadonlyArray<EditVersion>,
  fps: EditRational | null,
): string | null {
  const before = versions[0]?.framesBefore;
  const after = versions.at(-1)?.frames;
  if (fps === null || before === undefined || after === undefined || before === after) return null;
  const seconds = (Math.abs(after - before) * fps.den) / fps.num;
  if (seconds < 0.05) return null;
  return `${formatVideoSeconds(seconds)} ${after < before ? "shorter" : "longer"}`;
}

/** "Removed 14 s of pauses, then added music · 14 s shorter". */
export function videoFoldLabel(
  versions: ReadonlyArray<EditVersion>,
  fps: EditRational | null,
): string | null {
  const lines = versions.flatMap((version) => version.changes);
  if (lines.length === 0) return null;
  const changes = lines
    .map((line, index) => (index === 0 ? line : lowerFirst(line)))
    .join(", then ");
  const length = lengthChangeLabel(versions, fps);
  return length === null ? changes : `${changes} · ${length}`;
}

/** "Worked for 5 s": whole seconds, for people who don't read tenths. */
export function videoWorkedForLabel(elapsedMs: number | null, stopped: boolean): string {
  if (elapsedMs === null) return stopped ? "You stopped this response" : "Worked";
  const duration = formatVideoSeconds(Math.max(1, Math.round(elapsedMs / 1000)));
  return stopped ? `You stopped after ${duration}` : `Worked for ${duration}`;
}

/** A steered turn's later part: "Continued for 5 s", in the same whole seconds. */
export function videoContinuedForLabel(elapsedMs: number | null): string {
  if (elapsedMs === null) return "Continued";
  return `Continued for ${formatVideoSeconds(Math.max(1, Math.round(elapsedMs / 1000)))}`;
}

/** Video tools that never make a version: they read, or mark a comment. */
const NO_VERSION_VIDEO_TOOLS = new Set([
  "video_comment_picture",
  "video_comment_resolve",
  "video_comments",
  "video_edit_read",
  "video_export",
  "video_export_interchange",
  "video_frame",
  "video_job_cancel",
  "video_job_status",
  "video_library_list",
  "video_probe",
  "video_transcribe",
  "video_transcript_read",
  "video_versions",
]);

function videoToolNameOf(
  entry: Pick<WorkLogEntry, "structuredPayload" | "toolData">,
): string | null {
  const item = entry.structuredPayload;
  const data = entry.toolData as { toolName?: unknown; server?: unknown; tool?: unknown } | null;
  const name =
    item?.type === "dynamic_tool"
      ? item.toolName
      : typeof data?.toolName === "string"
        ? data.toolName
        : typeof data?.server === "string" && typeof data.tool === "string"
          ? `${data.server}.${data.tool}`
          : null;
  return isVideoToolName(name) ? name!.trim() : null;
}

const baseToolName = (name: string) => /video_[a-z_]+$/iu.exec(name)?.[0].toLowerCase() ?? name;

const failed = (entry: Pick<WorkLogEntry, "toolLifecycleStatus">) =>
  entry.toolLifecycleStatus === "failed" ||
  entry.toolLifecycleStatus === "declined" ||
  entry.toolLifecycleStatus === "stopped";

/** Whether a finished, successful video tool call may have changed the edit. */
function isVideoEditEntry(
  entry: Pick<WorkLogEntry, "structuredPayload" | "toolData" | "toolLifecycleStatus">,
): boolean {
  const name = videoToolNameOf(entry);
  return name !== null && !failed(entry) && !NO_VERSION_VIDEO_TOOLS.has(baseToolName(name));
}

/** A tool group's line in a video project: edits counted, never files or commands. */
export function videoToolGroupSummary(
  entries: ReadonlyArray<
    Pick<WorkLogEntry, "structuredPayload" | "toolData" | "toolLifecycleStatus">
  >,
): string {
  const edits = entries.filter(isVideoEditEntry).length;
  if (edits > 0) return `Made ${edits} ${edits === 1 ? "change" : "changes"} to your video`;
  return entries.some((entry) => videoToolNameOf(entry) !== null)
    ? "Checked your video"
    : "Worked on your video";
}

/**
 * The version a video tool row made: its reply's version saved at or after the call, so with two
 * versions in one reply (an Editor change in between) each row names its own.
 */
export function versionForEntry(
  log: VideoWorkLog | null,
  entry: Pick<
    WorkLogEntry,
    "runId" | "createdAt" | "structuredPayload" | "toolData" | "toolLifecycleStatus"
  >,
): number | null {
  if (log === null || !entry.runId || !isVideoEditEntry(entry)) return null;
  const versions = log.versionsByRunId.get(entry.runId);
  if (versions === undefined || versions.length === 0) return null;
  const startedAt = Date.parse(entry.createdAt);
  const made = Number.isNaN(startedAt)
    ? undefined
    : versions.find((version) => version.at >= startedAt);
  return (made ?? versions.at(-1)!).n;
}
