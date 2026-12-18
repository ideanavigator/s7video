// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Notes (S7V-102): a video project's notes file as plain text, in place of the Files browser.
 * It reads and saves only that one file, through the same project file RPCs Files uses.
 */
import type { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";

import { changeFileSaveSession, useFileSaveSession } from "../files/fileSaveSessions";
import { setProjectFileQueryData, useProjectFileQuery } from "../files/projectFilesQueryState";

/** The file a new video project's notes live in (`ManagedProjectFolders.ts`). */
export const NOTES_FILE = "README.md";

export const NOTES_PLACEHOLDER = "Write anything you want to remember about this video.";

const ignorePending = () => {};

export default function NotesPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}) {
  const { environmentId, cwd } = props;
  const file = useProjectFileQuery(environmentId, cwd, NOTES_FILE);
  const saveTarget = { environmentId, cwd, relativePath: NOTES_FILE };
  useFileSaveSession(saveTarget, ignorePending);
  const [edited, setEdited] = useState<string | null>(null);
  const loaded = file.data !== null || !file.isPending;
  const truncated = file.data?.truncated === true;
  const text = edited ?? file.data?.contents ?? "";

  return (
    <div className="flex min-h-0 flex-1 flex-col p-3" data-notes-panel>
      {truncated ? (
        <p className="pb-2 text-muted-foreground text-sm">
          These notes are too long to change here. Ask the assistant to edit them.
        </p>
      ) : null}
      <textarea
        aria-label="Notes"
        placeholder={NOTES_PLACEHOLDER}
        value={text}
        readOnly={!loaded || truncated}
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
