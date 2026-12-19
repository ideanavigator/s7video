// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Set-up's First video step (S7V-147): the editor's own footage or the bundled sample clip, a
 * name, and the library (preset to the one just made). Create video project goes through S7V-149's
 * `useCreateVideoProject`, like New video project: it makes and links the project, opens its first
 * chat with the Editor, then brings the footage or the sample into Media.
 */
import { type EnvironmentId, VIDEO_PROJECT_NAME_MAX } from "@t3tools/contracts";
import { FilmIcon, PlayIcon, XIcon } from "lucide-react";
import { type DragEvent, type ReactNode, type Ref, useId, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useLibraries } from "../../state/videoProjects";
import { BROWSER_ADD_MEDIA_HINT } from "../editor/addMediaHint";
import { mediaFileName } from "../editor/mediaImportByPath";
import { type LibraryChoice, LibraryPicker } from "../libraries/LibraryPicker";
import { footagePicking } from "../projects/footagePicking";
import {
  SAMPLE_CLIP_CREDIT,
  SAMPLE_PROJECT_NAME,
  useImportSampleClip,
  useSampleClipPath,
} from "../projects/sampleClip";
import { SaveLocation } from "../projects/SaveLocation";
import { type NewProjectLibrary, useCreateVideoProject } from "../projects/useCreateVideoProject";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { type SetupLibrary, SetupStepHeading } from "./EditorSetupParts";

type Source =
  | { readonly _tag: "none" }
  | { readonly _tag: "footage"; readonly paths: ReadonlyArray<string> }
  | { readonly _tag: "sample" };

export function FirstVideoStep(props: {
  readonly environmentId: EnvironmentId;
  readonly library: SetupLibrary | null;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onBack: () => void;
  /** The project's first chat is open (or failed to open, with the project made). */
  readonly onChatOpened: () => void;
}) {
  const { environmentId } = props;
  const id = useId();
  const libraries = useLibraries(environmentId);
  const samplePath = useSampleClipPath(environmentId);
  const createVideoProject = useCreateVideoProject(environmentId);
  const importSample = useImportSampleClip(environmentId);
  const [source, setSource] = useState<Source>({ _tag: "none" });
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState(false);
  const [picked, setPicked] = useState<LibraryChoice | null>(null);
  const [newLibraryName, setNewLibraryName] = useState("");
  const [libraryNameError, setLibraryNameError] = useState(false);
  const [busy, setBusyState] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const newLibraryInput = useRef<HTMLInputElement>(null);
  const footageCard = useRef<HTMLButtonElement>(null);
  const canAddFiles = footagePicking.available();
  const libraryList = libraries._tag === "ready" ? libraries.value : [];
  const choice: LibraryChoice =
    picked ??
    (props.library === null ? { _tag: "none" } : { _tag: "library", id: props.library.id });
  const footage = source._tag === "footage" ? source.paths : [];

  const setBusy = (next: boolean) => {
    setBusyState(next);
    props.onBusyChange(next);
  };
  /** The name the sample filled in goes when the sample does; one the editor typed stays. */
  const dropSampleName = () => {
    if (name === SAMPLE_PROJECT_NAME) setName("");
  };
  const addFootage = (paths: ReadonlyArray<string>) => {
    if (paths.length === 0) return;
    if (source._tag === "sample") dropSampleName();
    setSource({
      _tag: "footage",
      paths: [...footage, ...paths.filter((path) => !footage.includes(path))],
    });
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    addFootage([...event.dataTransfer.files].map(footagePicking.pathOf).filter(Boolean));
  };
  const chooseSample = () => {
    if (source._tag === "sample") {
      setSource({ _tag: "none" });
      dropSampleName();
      return;
    }
    setSource({ _tag: "sample" });
    if (name.trim().length === 0) {
      setName(SAMPLE_PROJECT_NAME);
      setNameError(false);
    }
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setNameError(true);
      nameInput.current?.focus();
      return;
    }
    if (choice._tag === "new" && newLibraryName.trim().length === 0) {
      setLibraryNameError(true);
      newLibraryInput.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    const library: NewProjectLibrary =
      choice._tag === "new" ? { _tag: "new", name: newLibraryName.trim() } : choice;
    const sample = source._tag === "sample" ? samplePath : null;
    // Promise callbacks rather than try/finally, which the React Compiler can't compile yet.
    await createVideoProject(
      { name: trimmed, library, footage },
      { onChatOpened: props.onChatOpened },
    )
      .then(async (result) => {
        if (result._tag === "failed") {
          setFailure(result.message);
          if (result.madeLibrary !== null) setPicked({ _tag: "library", id: result.madeLibrary });
          return;
        }
        if (sample !== null) await importSample(result.projectRef.projectId, sample);
      })
      .finally(() => setBusy(false));
  };

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SetupStepHeading title="Start your first video" focusOnOpen>
        Bring in your footage, or try a short sample to see how it works.
      </SetupStepHeading>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <SourceCard
          ref={footageCard}
          pressed={source._tag === "footage"}
          disabled={busy || !canAddFiles}
          icon={<FilmIcon aria-hidden className="size-5" />}
          title="Drop your footage"
          detail={
            canAddFiles
              ? footage.length > 0
                ? footage.map(mediaFileName).join(", ")
                : "Video and audio files. Click to choose."
              : BROWSER_ADD_MEDIA_HINT
          }
          onClick={() => void footagePicking.pick().then(addFootage)}
          onDragOver={(event) => {
            event.preventDefault();
            if (canAddFiles) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => (canAddFiles ? onDrop(event) : event.preventDefault())}
          dragging={dragging}
          clear={
            footage.length > 0 && !busy ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Clear footage"
                      onClick={() => {
                        footageCard.current?.focus();
                        setSource({ _tag: "none" });
                      }}
                    />
                  }
                >
                  <XIcon />
                </TooltipTrigger>
                <TooltipPopup>Clear footage</TooltipPopup>
              </Tooltip>
            ) : null
          }
        />
        <SourceCard
          pressed={source._tag === "sample"}
          disabled={busy || samplePath === null}
          icon={<PlayIcon aria-hidden className="size-5" />}
          title="Try a sample clip"
          detail={
            samplePath === null
              ? "The sample clip isn't in this copy of the app."
              : "A short talk, 2 min 19 s, 16:9."
          }
          onClick={chooseSample}
        />
      </div>
      {source._tag === "sample" ? (
        <p className="mt-2 text-xs text-muted-foreground">Sample clip: {SAMPLE_CLIP_CREDIT}</p>
      ) : null}

      <div className="mt-4 grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3">
        <Label htmlFor={`${id}-name`} className="mt-2">
          Video name
        </Label>
        <div className="flex flex-col gap-1.5">
          <Input
            ref={nameInput}
            id={`${id}-name`}
            value={name}
            placeholder="e.g. Spring launch film"
            maxLength={VIDEO_PROJECT_NAME_MAX}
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
              Give the video a name.
            </p>
          ) : null}
        </div>

        <Label htmlFor={`${id}-library`} className="mt-2">
          Library
        </Label>
        <div className="flex flex-col gap-2">
          <LibraryPicker
            id={`${id}-library`}
            libraries={libraryList}
            value={choice}
            disabled={busy}
            onChange={(next) => {
              setPicked(next);
              setLibraryNameError(false);
            }}
          />
          {choice._tag === "new" ? (
            <>
              <Input
                ref={newLibraryInput}
                aria-label="New library name"
                value={newLibraryName}
                placeholder="Library name, such as a client or brand"
                aria-invalid={libraryNameError}
                disabled={busy}
                onValueChange={(value) => {
                  setNewLibraryName(value);
                  if (value.trim().length > 0) setLibraryNameError(false);
                }}
              />
              {libraryNameError ? (
                <p className="text-destructive-foreground text-sm">
                  Name the new library, or pick another one.
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      <div className="mt-3 flex flex-col">
        <SaveLocation environmentId={environmentId} />
      </div>
      {failure !== null ? (
        <p role="alert" className="mt-3 text-destructive-foreground text-sm">
          {failure}
        </p>
      ) : null}
      <div className="mt-6 flex items-center justify-between gap-3">
        <Button type="button" variant="ghost" disabled={busy} onClick={props.onBack}>
          Back
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Spinner aria-hidden /> : null}
          {failure !== null ? "Try again" : "Create video project"}
        </Button>
      </div>
    </form>
  );
}

function SourceCard({
  ref,
  ...props
}: {
  readonly pressed: boolean;
  readonly disabled: boolean;
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly onClick: () => void;
  readonly onDragOver?: (event: DragEvent) => void;
  readonly onDragLeave?: () => void;
  readonly onDrop?: (event: DragEvent) => void;
  readonly dragging?: boolean;
  /** A button that un-picks what the card holds, beside it rather than inside it. */
  readonly clear?: ReactNode;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <div className="relative">
      <button
        ref={ref}
        type="button"
        aria-pressed={props.pressed}
        disabled={props.disabled}
        className={cn(
          "group flex size-full min-h-16 items-center gap-3 rounded-lg border border-dashed border-input px-4 py-3 text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent",
          props.pressed && "border-solid border-primary bg-primary/5 hover:bg-primary/5",
          props.dragging && "bg-accent",
          props.clear ? "pe-11" : null,
        )}
        onClick={props.onClick}
        onDragOver={props.onDragOver}
        onDragLeave={props.onDragLeave}
        onDrop={props.onDrop}
      >
        {/* Off, the icon and title dim; the reason it's off stays readable. */}
        <span className="shrink-0 text-muted-foreground group-disabled:opacity-64">
          {props.icon}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground group-disabled:opacity-64">
            {props.title}
          </span>
          <span className="line-clamp-2 text-xs text-muted-foreground">{props.detail}</span>
        </span>
      </button>
      {props.clear ? <div className="absolute end-2 top-2">{props.clear}</div> : null}
    </div>
  );
}
