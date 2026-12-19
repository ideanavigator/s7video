// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Set-up's Library step (S7V-147): an optional first library, named, with a client's logos, fonts,
 * templates or music dropped in. It makes the library with S7V-150's `library.create` and
 * `library.addFiles`; Skip for now makes nothing.
 */
import type { EnvironmentId } from "@t3tools/contracts";
import {
  ArrowRightIcon,
  FileIcon,
  ImageIcon,
  LayersIcon,
  MusicIcon,
  TypeIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { type DragEvent, useId, useRef, useState } from "react";

import { libraryEnvironment } from "../../state/libraries";
import { useAtomCommand } from "../../state/use-atom-command";
import { refreshVideoProjects } from "../../state/videoProjects";
import { mediaFileName } from "../editor/mediaImportByPath";
import { explanationOf } from "../editor/mediaErrorExplanation";
import { addingLine, addSummary } from "../libraries/libraryModel";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { toastManager } from "../ui/toast";
import { type SetupLibrary, SetupStepHeading } from "./EditorSetupParts";

/** As the Libraries page's New library allows (`LibraryName` in contracts). */
const LIBRARY_NAME_MAX = 80;

/** Only the desktop app can hand the server a file's path. One object, so tests can stand in. */
export const libraryFilePicking = {
  available: (): boolean => window.desktopBridge !== undefined,
  pick: async (): Promise<ReadonlyArray<string>> =>
    (await window.desktopBridge?.pickLibraryFiles({ multiple: true })) ?? [],
  pathOf: (file: File): string => window.desktopBridge?.getPathForFile(file) ?? "",
};

const KIND_ICONS = [
  { icon: ImageIcon, extensions: ["svg", "png", "jpg", "jpeg", "webp", "gif", "heic"] },
  { icon: TypeIcon, extensions: ["ttf", "otf", "woff", "woff2"] },
  { icon: LayersIcon, extensions: ["aep", "aet", "mogrt"] },
  { icon: MusicIcon, extensions: ["wav", "mp3", "aif", "aiff", "m4a", "flac", "ogg"] },
] as const;

function iconFor(path: string) {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  return (
    KIND_ICONS.find((kind) => (kind.extensions as ReadonlyArray<string>).includes(extension))
      ?.icon ?? FileIcon
  );
}

export function LibraryStep(props: {
  readonly environmentId: EnvironmentId;
  /** A library this set-up already made, when the editor came back to this step. */
  readonly library: SetupLibrary | null;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onBack: () => void;
  readonly onCreated: (library: SetupLibrary) => void;
  readonly onSkip: () => void;
}) {
  const { environmentId } = props;
  const id = useId();
  const create = useAtomCommand(libraryEnvironment.create, { reportFailure: false });
  const addFiles = useAtomCommand(libraryEnvironment.addFiles, { reportFailure: false });
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const dropZone = useRef<HTMLButtonElement>(null);
  const fileList = useRef<HTMLUListElement>(null);
  const [paths, setPaths] = useState<ReadonlyArray<string>>([]);
  // Focus goes to the next file's Remove, else the one before, else the drop zone.
  const remove = (path: string) => {
    const buttons = [...(fileList.current?.querySelectorAll("button") ?? [])];
    const index = paths.indexOf(path);
    (buttons[index + 1] ?? buttons[index - 1] ?? dropZone.current)?.focus();
    setPaths((current) => current.filter((entry) => entry !== path));
  };
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = progress !== null;
  const canAddFiles = libraryFilePicking.available();

  if (props.library !== null) {
    return (
      <>
        <SetupStepHeading title="Your first library is ready" focusOnOpen>
          {props.library.name} is ready. You can add more to it any time in Libraries.
        </SetupStepHeading>
        <div className="mt-6 flex items-center justify-between gap-3">
          <Button variant="ghost" onClick={props.onBack}>
            Back
          </Button>
          <Button onClick={() => props.onCreated(props.library!)}>
            Continue
            <ArrowRightIcon />
          </Button>
        </div>
      </>
    );
  }

  const addPaths = (more: ReadonlyArray<string>) =>
    setPaths((current) => [...current, ...more.filter((path) => !current.includes(path))]);
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    addPaths([...event.dataTransfer.files].map(libraryFilePicking.pathOf).filter(Boolean));
  };

  const setWorking = (next: { done: number; total: number } | null) => {
    setProgress(next);
    props.onBusyChange(next !== null);
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setNameError(true);
      nameInput.current?.focus();
      return;
    }
    setFailure(null);
    setWorking({ done: 0, total: paths.length });
    const made = await create({ environmentId, input: { name: trimmed } });
    if (made._tag === "Failure") {
      setWorking(null);
      setFailure(explanationOf(made));
      return;
    }
    if (paths.length > 0) {
      const added = await addFiles({
        environmentId,
        input: {
          id: made.value.id,
          paths: [...paths],
          onProgress: (done: number, total: number) => setProgress({ done, total }),
        },
      });
      if (added._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: `Couldn't add the files to ${trimmed}`,
          description: `${explanationOf(added)} Add them later in Libraries.`,
        });
      } else if (added.value.notAdded.length > 0) {
        const summary = addSummary(trimmed, added.value);
        toastManager.add({
          type: "warning",
          title: summary.line,
          description: summary.notAdded.map((entry) => `${entry.name}: ${entry.reason}`).join("\n"),
        });
      }
    }
    refreshVideoProjects(environmentId);
    setWorking(null);
    props.onCreated({ id: made.value.id, name: trimmed });
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SetupStepHeading
        title="Create your first library"
        badge={<Badge variant="outline">Optional</Badge>}
      >
        A library holds one brand's or client's things: logo, fonts, After Effects templates and
        music. Make one per client; each project links to the library it needs.
      </SetupStepHeading>
      <div className="mt-5 grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-4 gap-y-1.5">
        <Label htmlFor={`${id}-name`} className="mt-2">
          Library name
        </Label>
        <div className="flex flex-col gap-1.5">
          <Input
            ref={nameInput}
            id={`${id}-name`}
            autoFocus
            value={name}
            placeholder="e.g. Acme Studio"
            maxLength={LIBRARY_NAME_MAX}
            aria-invalid={nameError}
            aria-describedby={nameError ? `${id}-name-error` : undefined}
            disabled={busy}
            onValueChange={(value) => {
              setName(value);
              if (value.trim().length > 0) setNameError(false);
            }}
          />
          {nameError ? (
            <p id={`${id}-name-error`} className="text-destructive-foreground text-sm">
              Name the library, or skip this step.
            </p>
          ) : null}
        </div>
      </div>
      <button
        ref={dropZone}
        type="button"
        className="mt-4 flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-input px-4 py-5 text-center text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent data-[dragging=true]:bg-accent"
        data-dragging={dragging}
        disabled={busy || !canAddFiles}
        onClick={() => void libraryFilePicking.pick().then(addPaths)}
        onDragOver={(event) => {
          event.preventDefault();
          if (canAddFiles) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => (canAddFiles ? onDrop(event) : event.preventDefault())}
      >
        <UploadIcon aria-hidden className="size-4 text-muted-foreground" />
        <span className="font-medium text-foreground">Drop logos, fonts, templates or music</span>
        <span className="text-xs text-muted-foreground">
          {canAddFiles
            ? ".svg .png .otf .ttf .aep .mogrt .wav, or click to choose"
            : "Use the desktop app to add files. You can add them later in Libraries."}
        </span>
      </button>
      {paths.length > 0 ? (
        <ul ref={fileList} aria-label="Files to add" className="mt-3 flex flex-wrap gap-2">
          {paths.map((path) => {
            const Icon = iconFor(path);
            const fileName = mediaFileName(path);
            return (
              <li
                key={path}
                className="flex max-w-full items-center gap-1.5 rounded-md border border-border bg-background py-0.5 pr-0.5 pl-2 text-sm"
              >
                <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{fileName}</span>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost-muted"
                        aria-label={`Remove ${fileName}`}
                        disabled={busy}
                        onClick={() => remove(path)}
                      />
                    }
                  >
                    <XIcon />
                  </TooltipTrigger>
                  <TooltipPopup>Remove {fileName}</TooltipPopup>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      ) : null}
      {progress !== null ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner aria-hidden />
          {progress.total > 0 && progress.done > 0
            ? `${addingLine(name.trim(), progress.total)} ${progress.done} of ${progress.total}`
            : progress.total > 0
              ? addingLine(name.trim(), progress.total)
              : `Making ${name.trim()}…`}
        </p>
      ) : null}
      {failure !== null ? (
        <p role="alert" className="mt-3 text-destructive-foreground text-sm">
          {failure}
        </p>
      ) : null}
      <div className="mt-6 flex items-center justify-between gap-3">
        <Button type="button" variant="ghost" disabled={busy} onClick={props.onBack}>
          Back
        </Button>
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={props.onSkip}>
            Skip for now
          </Button>
          <Button type="submit" disabled={busy}>
            {failure !== null ? "Try again" : "Create library"}
          </Button>
        </div>
      </div>
    </form>
  );
}
