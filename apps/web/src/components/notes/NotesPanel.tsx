// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Notes (S7V-102): a video project's notes file as plain text, in place of the Files browser.
 * It reads and saves only that one file, through the same project file RPCs Files uses.
 */
import { AuthFilesystemWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";

import { useEnvironmentScope } from "~/state/session";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { changeFileSaveSession, useFileSaveSession } from "../files/fileSaveSessions";
import { setProjectFileQueryData, useProjectFileQuery } from "../files/projectFilesQueryState";

/** The file a new video project's notes live in (`ManagedProjectFolders.ts`). */
export const NOTES_FILE = "README.md";

export const NOTES_PLACEHOLDER = "Write anything you want to remember about this video.";

const NOTES_HINT = `${NOTES_PLACEHOLDER} Notes save as you type.`;

const ignorePending = () => {};

/** Why the notes can't be changed here, in one plain line, or null when they can. */
function readOnlyReason(state: {
  readonly loaded: boolean;
  readonly unreadable: boolean;
  readonly truncated: boolean;
  readonly canWrite: boolean;
}): string | null {
  if (!state.loaded) return null;
  if (state.unreadable)
    return "These notes can't be opened right now. Ask the assistant to read them.";
  if (state.truncated)
    return "These notes are too long to change here. Ask the assistant to edit them.";
  if (!state.canWrite)
    return "You can read these notes here, but this connection can't change them.";
  return null;
}

export default function NotesPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}) {
  const { environmentId, cwd } = props;
  const file = useProjectFileQuery(environmentId, cwd, NOTES_FILE);
  const { canReadFiles } = useFilesystemReadAccess(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const saveTarget = { environmentId, cwd, relativePath: NOTES_FILE };
  useFileSaveSession(saveTarget, ignorePending);

  const loaded = file.data !== null || !file.isPending;
  // A missing file is fine (the notes start empty); a failed read is not, or typing would
  // replace notes we never showed.
  const unreadable =
    loaded &&
    file.data === null &&
    (file.readError !== null || (!canReadFiles && file.error !== null));
  const truncated = file.data?.truncated === true;
  const fileContents = file.data?.contents ?? "";
  // Own edits echo back through the query cache; any other change to the file (the assistant, or
  // Files under More tools) replaces the text here, so a stale copy is never saved over it.
  const [lastFile, setLastFile] = useState(fileContents);
  const [edited, setEdited] = useState<string | null>(null);
  if (fileContents !== lastFile) {
    setLastFile(fileContents);
    if (fileContents !== edited) setEdited(null);
  }
  const text = edited ?? fileContents;
  const reason = readOnlyReason({ loaded, unreadable, truncated, canWrite });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3" data-notes-panel>
      <p className="text-muted-foreground text-sm">{reason ?? NOTES_HINT}</p>
      <textarea
        aria-label="Notes"
        placeholder={NOTES_PLACEHOLDER}
        value={text}
        readOnly={!loaded || reason !== null}
        spellCheck
        onChange={(event) => {
          const contents = event.target.value;
          setEdited(contents);
          setProjectFileQueryData(environmentId, cwd, NOTES_FILE, contents);
          changeFileSaveSession(saveTarget, contents);
        }}
        className="min-h-0 w-full flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-foreground text-sm leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/24"
      />
    </div>
  );
}
