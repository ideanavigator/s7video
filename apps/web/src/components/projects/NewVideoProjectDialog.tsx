// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * New video project (S7V-149, S7V-103 AC-1 and AC-2): a name, a library and, if the editor has it,
 * footage. Create project makes the project, links the library, opens its first chat with the
 * Editor and then brings the footage into Media. A footage file that can't be added never undoes
 * the project: it says why, and the file can be added again in the chat.
 */
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, LibraryId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { FilmIcon, XIcon } from "lucide-react";
import { type DragEvent, useId, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { environmentProjects } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  refreshVideoProjects,
  useLibraries,
  videoProjectEnvironment,
} from "../../state/videoProjects";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { BROWSER_ADD_MEDIA_HINT } from "../editor/addMediaHint";
import { explanationOf } from "../editor/mediaErrorExplanation";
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
import { toastManager } from "../ui/toast";
import {
  closeNewVideoProjectDialog,
  useNewVideoProjectDialogStore,
} from "./newVideoProjectDialogStore";
import { footagePicking } from "./footagePicking";
import { useImportFootage } from "./projectData";
import { useStartProjectChat } from "./useStartProjectChat";

const LAST_LIBRARY_KEY = "t3code:last-video-project-library";
const NO_LAST_LIBRARY = "";

const fileName = (path: string) => path.split(/[\\/]/u).at(-1) ?? path;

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
  const [nameError, setNameError] = useState(false);
  const [picked, setPicked] = useState<LibraryChoice | null>(null);
  const [newLibraryName, setNewLibraryName] = useState("");
  const [footage, setFootage] = useState<ReadonlyArray<string>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const createLibrary = useAtomCommand(videoProjectEnvironment.createLibrary, {
    reportFailure: false,
  });
  const createProject = useAtomCommand(videoProjectEnvironment.create, { reportFailure: false });
  const importFootage = useImportFootage();
  const startChat = useStartProjectChat();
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
      setError("Name the new library, or pick another one.");
      return;
    }
    setBusy(true);
    setError(null);
    let libraryId: LibraryId | null = choice._tag === "library" ? choice.id : null;
    if (choice._tag === "new") {
      const made = await createLibrary({
        environmentId,
        input: { name: newLibraryName.trim() },
      });
      if (made._tag === "Failure") {
        setBusy(false);
        setError(explanationOf(made));
        return;
      }
      libraryId = made.value.id;
      setPicked({ _tag: "library", id: made.value.id });
    }
    const created = await createProject({ environmentId, input: { name: trimmed, libraryId } });
    if (created._tag === "Failure") {
      setBusy(false);
      setError(explanationOf(created));
      return;
    }
    setLastLibrary(libraryId ?? NO_LAST_LIBRARY);
    refreshVideoProjects(environmentId);
    const projectRef = scopeProjectRef(environmentId, created.value.projectId);
    await waitForAtomValue({
      registry: appAtomRegistry,
      atom: environmentProjects.projectAtom(projectRef),
      predicate: (project) => project !== null,
      timeoutMs: 5_000,
    });
    const opened = await startChat(projectRef);
    closeNewVideoProjectDialog();
    if (opened._tag === "failed") {
      toastManager.add({
        type: "error",
        title: "Your project is ready",
        description: opened.message,
      });
    }
    if (created.value.libraryId === null && libraryId !== null) {
      toastManager.add({
        type: "warning",
        title: "The project isn't linked to the library",
        description: "Link it on the project page.",
      });
    }
    await importFootage(projectRef, footage);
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
                  placeholder="Summer promo"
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
                    setError(null);
                  }}
                />
                {choice._tag === "new" ? (
                  <Input
                    aria-label="New library name"
                    value={newLibraryName}
                    placeholder="Library name, such as a client or brand"
                    disabled={busy}
                    onValueChange={setNewLibraryName}
                  />
                ) : null}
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
                    Drop footage, or add it later in the chat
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
                        <span className="min-w-0 flex-1 truncate">{fileName(path)}</span>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={`Remove ${fileName(path)}`}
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
            {error !== null ? (
              <p role="alert" className="mt-4 text-destructive-foreground text-sm">
                {error}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter className="sm:items-center sm:justify-between">
            <p className="text-muted-foreground text-sm">
              You can change the library later on the project page.
            </p>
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
                {error !== null ? "Try again" : "Create project"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
