// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor panel's speech model notice (S7V-067, S7V-105): one line, shown only when something
 * needs the model (the assistant asked for it, or the Transcript tab opened on a clip with no
 * words) and the project has clips. "Not now" hides it until the next such moment. The download
 * still needs a yes, in the dialog; closing the dialog only closes it.
 */
import type { ScopedProjectRef, TranscribeModel, TranscribeModelsStatus } from "@t3tools/contracts";
import { AudioLinesIcon, DownloadIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";

import {
  anySpeechModelReady,
  useSpeechModelRequests,
  useSpeechModelStatus,
} from "../../editor/editStore";
import { useMediaLibrary } from "../../state/media";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { IconAction } from "./IconAction";
import { type FoundModel, formatGigabytes, ModelDownloadDialog } from "./ModelDownloadDialog";
import { REUSE_STAGE, useModelDownload } from "./useModelDownload";

/** The notice's sentence, with the size of the model this Mac would download. */
function speechModelPrompt(status: TranscribeModelsStatus): string {
  const size = formatGigabytes(status.profiles[status.recommended].sizeBytes);
  return `Captions and cutting pauses need the speech model (${size}, downloads once).`;
}
const SPEECH_MODEL_DOWNLOAD = "Download the speech model";
/** The notice folded into one icon button (S7V-083): what it needs, and what the button does. */
export const SPEECH_MODEL_FOLDED =
  "Captions and cutting pauses need the speech model. Download it…";

export function SpeechModelPrompt(props: {
  readonly projectRef: ScopedProjectRef;
  /**
   * Where the notice folds to when its line would hide the Editor's tabs (S7V-083): one icon
   * button there, which opens the same download dialog; "Not now" is in the dialog.
   */
  readonly foldInto?: HTMLElement | null | undefined;
}) {
  const { environmentId, projectId } = props.projectRef;
  const status = useSpeechModelStatus(environmentId);
  const requested = useSpeechModelRequests((state) => state.requested[environmentId] === true);
  const library = useMediaLibrary(props.projectRef);
  const model = useModelDownload(environmentId, projectId);
  const [open, setOpen] = useState(false);

  if (status === null || anySpeechModelReady(status)) return null;
  const running = model.job !== null && model.state === null;
  // Never on an empty project: nothing there needs words yet.
  const hasClips = library._tag === "ready" && library.snapshot.items.length > 0;
  if (!running && !open && !(requested && hasClips)) return null;

  const take = async (choice: TranscribeModel, reuse?: FoundModel["reuse"]) => {
    const outcome = await model.start(choice, reuse);
    if (outcome === "failed") return;
    setOpen(false);
    if (outcome === "downloaded") {
      toastManager.add({
        type: "success",
        title: "Speech model ready",
        description: "Ask the assistant to go on with your edit.",
      });
    }
  };

  const checking = model.job?.stage === REUSE_STAGE;
  const progress = Math.round((model.job?.progress ?? 0) * 100);
  const ask = () => {
    model.reset();
    setOpen(true);
  };
  const dialog = open ? (
    <ModelDownloadDialog
      open
      status={status}
      state={model.state ?? { phase: "asking" }}
      onDownload={(choice) => void take(choice)}
      onUse={(found) => void take(found.model, found.reuse)}
      hideFound={model.reuseRefused}
      onCancelDownload={model.cancel}
      onClose={() => setOpen(false)}
      onDismiss={() => {
        setOpen(false);
        void model.notNow();
      }}
    />
  ) : null;

  // A download someone else started keeps its line: its progress is the thing to read.
  if (props.foldInto != null && !running) {
    return (
      <>
        {createPortal(
          <IconAction label={SPEECH_MODEL_FOLDED} onClick={ask}>
            <AudioLinesIcon aria-hidden className="text-info" />
          </IconAction>,
          props.foldInto,
        )}
        {dialog}
      </>
    );
  }

  return (
    // One line (S7V-101, the layout part of audit finding 8), so it never squeezes the player.
    <div
      role="region"
      aria-label="Speech model"
      className="flex min-h-9 shrink-0 items-center gap-2 rounded-md border border-info/32 bg-info/4 py-0.5 ps-2.5 pe-1 text-sm"
    >
      <AudioLinesIcon aria-hidden className="size-4 shrink-0 text-info" />
      {running ? (
        <span className="min-w-0 flex-1 truncate">
          <span>
            {checking
              ? "Checking the speech model copy on this Mac…"
              : "Downloading the speech model…"}
          </span>{" "}
          <span className="text-muted-foreground tabular-nums">
            {progress}% {checking ? "checked" : "downloaded"}
          </span>
        </span>
      ) : (
        // The ticket's sentence; a narrow window cuts it, so its tooltip holds the whole of it.
        <Tooltip>
          <TooltipTrigger render={<span className="min-w-0 flex-1 truncate" />}>
            {speechModelPrompt(status)}
          </TooltipTrigger>
          <TooltipPopup side="bottom">{speechModelPrompt(status)}</TooltipPopup>
        </Tooltip>
      )}
      {running ? null : (
        <>
          <IconAction label={SPEECH_MODEL_DOWNLOAD} onClick={ask}>
            <DownloadIcon aria-hidden />
          </IconAction>
          <IconAction label="Not now" onClick={() => void model.notNow()}>
            <XIcon aria-hidden />
          </IconAction>
        </>
      )}
      {dialog}
    </div>
  );
}
