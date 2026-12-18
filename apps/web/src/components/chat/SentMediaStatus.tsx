// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Under a clip sent in a video project's chat (S7V-105): "Adding to Media…" with its progress,
 * then "In Media", or why it failed with "Try again". The server imports it when the message is
 * sent, whatever the assistant does next.
 */
import type { MediaAttachmentImport, ScopedThreadRef } from "@t3tools/contracts";
import { CheckIcon, CircleAlertIcon, RotateCcwIcon } from "lucide-react";

import { useIsVideoProject } from "../../editor/editStore";
import { mediaEnvironment, useMediaLibrary } from "../../state/media";
import { useQuietThreadShell } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { IconAction } from "../editor/IconAction";
import { MediaProgressBar } from "../editor/MediaProgressBar";

export function SentMediaStatus(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly attachmentId: string;
}) {
  const shell = useQuietThreadShell(props.threadRef);
  const projectRef =
    props.threadRef === null || shell === null
      ? null
      : { environmentId: props.threadRef.environmentId, projectId: shell.projectId };
  const videoProject = useIsVideoProject(projectRef);
  const library = useMediaLibrary(videoProject ? projectRef : null);
  const retry = useAtomCommand(mediaEnvironment.retryAttachment, { reportFailure: false });
  if (projectRef === null || library._tag !== "ready") return null;
  const entry = library.snapshot.attachments?.find(
    (attachment) => attachment.attachmentId === props.attachmentId,
  );
  if (entry === undefined) return null;
  return (
    <SentMediaStatusLine
      entry={entry}
      onRetry={() =>
        void retry({
          environmentId: projectRef.environmentId,
          input: { projectId: projectRef.projectId, attachmentId: props.attachmentId },
        })
      }
    />
  );
}

export function SentMediaStatusLine(props: {
  readonly entry: MediaAttachmentImport;
  readonly onRetry: () => void;
}) {
  const { entry } = props;
  if (entry.status === "importing") {
    const percent = Math.round((entry.progress ?? 0) * 100);
    return (
      <div role="status" className="flex items-center gap-2 text-muted-foreground text-xs">
        <span>Adding to Media…</span>
        <MediaProgressBar label="Adding to Media" percent={percent} />
        <span className="tabular-nums">{percent}%</span>
      </div>
    );
  }
  if (entry.status === "done") {
    return (
      <div role="status" className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <CheckIcon aria-hidden className="size-3.5 text-success" />
        <span>In Media</span>
      </div>
    );
  }
  return (
    <div role="alert" className="flex items-center gap-1.5 text-xs">
      <CircleAlertIcon aria-hidden className="size-3.5 shrink-0 text-destructive-foreground" />
      <span className="min-w-0 text-destructive-foreground">
        Not added to Media. {entry.explanation ?? "The clip couldn't be added."}
      </span>
      <IconAction label="Try again" onClick={props.onRetry}>
        <RotateCcwIcon aria-hidden />
      </IconAction>
    </div>
  );
}
