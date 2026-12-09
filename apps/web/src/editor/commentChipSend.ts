// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * What a send does for the comment tags in its message (S7V-084): reads the comments as they are
 * now, and each sent comment's picture, through the comment store. This is the only place a
 * comment's note or picture is made ready for a provider, and it runs only inside a send the
 * creator started.
 */
import type {
  ComposerContextRecord,
  EnvironmentId,
  ProjectId,
  VideoCommentContextRecord,
} from "@t3tools/contracts";

import { toastManager } from "../components/ui/toast";
import { useAtomCommand } from "../state/use-atom-command";
import {
  type CommentSend,
  commentsUncheckedToast,
  cutTagsToast,
  isVideoCommentRecord,
  prepareCommentSend,
  sendTakesCommentPictures,
  unchangedCommentSend,
} from "./commentChips";
import { commentPictureJpeg } from "./commentPicture";
import { commentEnvironment } from "./commentStore";

const dataUrlOf = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error ?? new Error("unreadable")));
    reader.readAsDataURL(file);
  });

/** Drafts whose comments are being read for a send, so a second Enter does not send twice. */
const preparing = new Set<string>();

/** Runs `work` unless this draft's earlier send is still being made ready; then null. */
async function oncePerDraft<A>(draftKey: string, work: () => Promise<A>): Promise<A | null> {
  if (preparing.has(draftKey)) return null;
  preparing.add(draftKey);
  try {
    return await work();
  } finally {
    preparing.delete(draftKey);
  }
}

export function useCommentChipSend(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  /** The draft being sent. */
  readonly draftKey: string;
}) {
  const { environmentId, draftKey } = input;
  const list = useAtomCommand(commentEnvironment.list, { reportFailure: false });
  const still = useAtomCommand(commentEnvironment.still, { reportFailure: false });

  const loadPicture = async (record: VideoCommentContextRecord) => {
    const result = await still({
      environmentId,
      input: { projectId: record.projectId, commentId: record.commentId },
    });
    if (result._tag !== "Success") return null;
    const file = await commentPictureJpeg(record.commentId, result.value.pngBase64);
    // A data URL needs no release, whichever way the send ends.
    return file === null ? null : { file, previewUrl: await dataUrlOf(file) };
  };

  return {
    unchanged: unchangedCommentSend,
    needsPreparing: (records: ReadonlyArray<ComposerContextRecord>) =>
      records.some(isVideoCommentRecord),
    /**
     * Null when nothing is to be sent: an earlier send of this draft is still being made ready,
     * or the comment list could not be read (the creator is told).
     */
    prepare: (send: {
      readonly prompt: string;
      readonly records: ReadonlyArray<ComposerContextRecord>;
      readonly attachmentCount: number;
      /** The provider of every model the message goes to. */
      readonly providers: ReadonlyArray<string>;
    }): Promise<CommentSend | null> =>
      oncePerDraft(draftKey, async () => {
        const projectId =
          send.records.find(isVideoCommentRecord)?.projectId ?? input.projectId ?? null;
        const listed =
          projectId === null ? null : await list({ environmentId, input: { projectId } });
        const prepared = await prepareCommentSend({
          prompt: send.prompt,
          records: send.records,
          attachmentCount: send.attachmentCount,
          pictures: sendTakesCommentPictures(send.providers),
          comments: listed?._tag === "Success" ? listed.value.comments : null,
          loadPicture,
        });
        if (prepared === null) toastManager.add(commentsUncheckedToast());
        else if (prepared.cut > 0) toastManager.add(cutTagsToast(prepared.cut));
        return prepared;
      }),
  };
}
