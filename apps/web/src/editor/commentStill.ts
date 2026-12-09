// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A comment's saved picture for the page (S7V-083, S7V-084): read through `comments.still`, by
 * the comment's id, and kept for the rows and tags that show it again.
 */
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts";

import { useAtomCommand } from "../state/use-atom-command";
import { pngDataUrl } from "./commentMarks";
import { commentEnvironment } from "./commentStore";

/** Pictures already fetched, newest last; a few dozen 960 px PNGs at most. */
const STILL_CACHE_MAX = 40;
const stillCache = new Map<string, Promise<string | null>>();

function cachedStill(key: string, load: () => Promise<string | null>): Promise<string | null> {
  const known = stillCache.get(key);
  if (known !== undefined) return known;
  const pending = load();
  stillCache.set(key, pending);
  if (stillCache.size > STILL_CACHE_MAX) stillCache.delete(stillCache.keys().next().value!);
  // A failed fetch is asked for again the next time it is wanted.
  void pending.then((url) => (url === null ? stillCache.delete(key) : undefined));
  return pending;
}

/** Fetches a comment's picture as a data URL, or null when it has none or can't be read. */
export function useCommentStillLoader(): (
  projectRef: ScopedProjectRef,
  commentId: string,
) => Promise<string | null> {
  const fetchStill = useAtomCommand(commentEnvironment.still, { reportFailure: false });
  return (projectRef, commentId) =>
    cachedStill(`${scopedProjectKey(projectRef)}:${commentId}`, async () => {
      const result = await fetchStill({
        environmentId: projectRef.environmentId,
        input: { projectId: projectRef.projectId, commentId },
      });
      return result._tag === "Success" ? pngDataUrl(result.value.pngBase64) : null;
    });
}
