// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * New video project (S7V-149, S7V-103 AC-1 and AC-2): a name, a library and, if the editor has it,
 * footage. Create project makes the project, links the library, opens its first chat with the
 * Editor and then brings the footage into Media. A footage file that can't be added never undoes
 * the project: it says why, and the file can be added again in the chat.
 */
import { type EnvironmentId, type LibraryId, VIDEO_PROJECT_NAME_MAX } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { FilmIcon, XIcon } from "lucide-react";
import { type DragEvent, useId, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useLibraries } from "../../state/videoProjects";
import { BROWSER_ADD_MEDIA_HINT } from "../editor/addMediaHint";
import { mediaFileName } from "../editor/mediaImportByPath";
import { type LibraryChoice, LibraryPicker } from "../libraries/LibraryPicker";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import {
  closeNewVideoProjectDialog,
  useNewVideoProjectDialogStore,
} from "./newVideoProjectDialogStore";
import { footagePicking } from "./footagePicking";
import { useVideoProjectCards } from "./projectData";
import { SaveLocation } from "./SaveLocation";
import { type NewProjectLibrary, useCreateVideoProject } from "./useCreateVideoProject";

const LAST_LIBRARY_KEY = "t3code:last-video-project-library";
const NO_LAST_LIBRARY = "";

export function NewVideoProjectDialogHost() {
  const open = useNewVideoProjectDialogStore((state) => state.open);
  const environmentId = usePrimaryEnvironmentId();
  return open && environmentId !== null ? (
    <NewVideoProjectDialog environmentId={environmentId} />
  ) : null;
}

/** The last library picked here, while it still exists; otherwise No library. */
function initialChoice(
  lastLibrary: string,
  libraries: ReadonlyArray<{ readonly id: LibraryId }>,
): LibraryChoice {
  const last = libraries.find((library) => library.id === lastLibrary);
  return last === undefined ? { _tag: "none" } : { _tag: "library", id: last.id };
}

function NewVideoProjectDialog(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const id = useId();
  const libraries = useLibraries(environmentId);
  const [lastLibrary, setLastLibrary] = useLocalStorage(
    LAST_LIBRARY_KEY,
    NO_LAST_LIBRARY,
    Schema.String,
  );
  const [name, setName] = useState("");
  const cards = useVideoProjectCards();
  const sameName =
    cards._tag === "ready" &&
    name.trim().length > 0 &&
    cards.value.some(
      (card) => card.name.localeCompare(name.trim(), undefined, { sensitivity: "base" }) === 0,
    );
  const [nameError, setNameError] = useState(false);
  const [picked, setPicked] = useState<LibraryChoice | null>(null);
  const [newLibraryName, setNewLibraryName] = useState("");
  const [footage, setFootage] = useState<ReadonlyArray<string>>([]);
  const [busy, setBusy] = useState(false);
  const [libraryNameError, setLibraryNameError] = useState(false);
  // A failed create; the primary button then reads Try again.
  const [failure, setFailure] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const createVideoProject = useCreateVideoProject(environmentId);
  const canAddFiles = footagePicking.available();

  const libraryList = libraries._tag === "ready" ? libraries.value : [];
  // Until the editor picks, the choice follows the list as it loads.
  const choice = picked ?? initialChoice(lastLibrary, libraryList);

  const addPaths = (paths: ReadonlyArray<string>) =>
    setFootage((current) => [...current, ...paths.filter((path) => !current.includes(path))]);
  const pickFootage = async () => {
    addPaths(await footagePicking.pick());
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    addPaths([...event.dataTransfer.files].map(footagePicking.pathOf).filter(Boolean));
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setNameError(true);
      return;
    }
    if (choice._tag === "new" && newLibraryName.trim().length === 0) {
      setLibraryNameError(true);
      return;
    }
    setBusy(true);
    setFailure(null);
    const library: NewProjectLibrary =
      choice._tag === "new" ? { _tag: "new", name: newLibraryName.trim() } : choice;
    // Promise callbacks rather than try/finally, which the React Compiler can't compile yet.
    await createVideoProject(
      { name: trimmed, library, footage },
      {
        onChatOpened: (libraryId) => {
          setLastLibrary(libraryId ?? NO_LAST_LIBRARY);
          closeNewVideoProjectDialog();
        },
      },
    )
      .then((result) => {
        if (result._tag !== "failed") return;
        setFailure(result.message);
        if (result.madeLibrary !== null) setPicked({ _tag: "library", id: result.madeLibrary });
      })
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) closeNewVideoProjectDialog();
      }}
    >
      <DialogPopup className="sm:max-w-xl">
        <form
          className="flex min-h-0 flex-col"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>New video project</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-4 gap-y-4">
              <div className="pt-2">
                <Label htmlFor={`${id}-name`}>Name</Label>
              </div>
              <div className="flex flex-col gap-1.5">
                <Input
                  id={`${id}-name`}
                  autoFocus
                  value={name}
                  placeholder="e.g. Summer promo"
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
                    Give the project a name.
                  </p>
                ) : name.length >= VIDEO_PROJECT_NAME_MAX ? (
                  <p className="text-muted-foreground text-xs" role="status">
                    Names can be up to {VIDEO_PROJECT_NAME_MAX} characters.
                  </p>
                ) : sameName ? (
                  <p className="text-muted-foreground text-xs" role="status">
                    You already have a project with this name. You can still use it.
                  </p>
                ) : null}
              </div>

              <div className="pt-2">
                <Label htmlFor={`${id}-library`}>Library</Label>
              </div>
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
                      aria-label="New library name"
                      value={newLibraryName}
                      placeholder="Library name, such as a client or brand"
                      aria-invalid={libraryNameError}
                      aria-describedby={libraryNameError ? `${id}-library-error` : undefined}
                      disabled={busy}
                      onValueChange={(value) => {
                        setNewLibraryName(value);
                        if (value.trim().length > 0) setLibraryNameError(false);
                      }}
                    />
                    {libraryNameError ? (
                      <p id={`${id}-library-error`} className="text-destructive-foreground text-sm">
                        Name the new library, or pick another one.
                      </p>
                    ) : null}
                  </>
                ) : null}
                <p className="text-muted-foreground text-xs">
                  You can change the library later on the project page.
                </p>
              </div>

              <span className="pt-2 font-medium text-sm">Footage</span>
              <div className="flex flex-col gap-2">
                {canAddFiles ? (
                  <button
                    type="button"
                    className="flex min-h-14 items-center justify-center gap-2 rounded-lg border border-dashed border-input px-4 text-muted-foreground text-sm hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[dragging=true]:bg-accent"
                    data-dragging={dragging}
                    disabled={busy}
                    onClick={() => void pickFootage()}
                    onDragOver={(event) => {
                      event.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                  >
                    <FilmIcon aria-hidden className="size-4" />
                    Drop footage or click to choose. You can also add it later in the chat.
                  </button>
                ) : (
                  <p className="pt-2 text-muted-foreground text-sm">
                    Add footage later in the chat. {BROWSER_ADD_MEDIA_HINT}
                  </p>
                )}
                {footage.length > 0 ? (
                  <ul aria-label="Footage to add" className="flex flex-col gap-1">
                    {footage.map((path) => (
                      <li key={path} className="flex items-center gap-2 text-sm">
                        <FilmIcon aria-hidden className="size-3.5 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{mediaFileName(path)}</span>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={`Remove ${mediaFileName(path)}`}
                          disabled={busy}
                          onClick={() =>
                            setFootage((current) => current.filter((entry) => entry !== path))
                          }
                        >
                          <XIcon />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
            <div className="mt-4 flex flex-col">
              <SaveLocation environmentId={environmentId} />
            </div>
            {failure !== null ? (
              <p role="alert" className="mt-4 text-destructive-foreground text-sm">
                {failure}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <div className="flex gap-2 max-sm:flex-col-reverse">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={closeNewVideoProjectDialog}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? <Spinner aria-hidden /> : null}
                {failure !== null ? "Try again" : "Create project"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
