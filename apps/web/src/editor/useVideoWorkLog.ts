// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { ScopedProjectRef, ThreadId } from "@t3tools/contracts";
import { useState } from "react";

import { useVideoChatVersions } from "./editStore";
import { buildVideoWorkLog, sameVideoWorkLog, type VideoWorkLog } from "./videoWorkLog";

/**
 * The chat's versions in a video project, null in a code project (S7V-103). Kept the same object
 * while its content is, so the timeline doesn't derive its rows again on every edit refetch.
 */
export function useVideoWorkLog(
  projectRef: ScopedProjectRef | null,
  threadId: ThreadId | null,
): VideoWorkLog | null {
  const chat = useVideoChatVersions(projectRef);
  const next = chat === null ? null : buildVideoWorkLog(chat.versions, threadId, chat.fps);
  const [held, setHeld] = useState<VideoWorkLog | null>(next);
  if (!sameVideoWorkLog(held, next)) {
    setHeld(next);
    return next;
  }
  return held;
}
