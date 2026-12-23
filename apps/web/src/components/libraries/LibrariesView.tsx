// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The Libraries page as it looks (S7V-151, PRD-005 §5.1, mock-up 11): a row of library cards,
// the chosen library's linked projects and sections, filters, search and dropping files. It owns
// its dialogs; every change goes through `actions`, so a test can drive it without a server.
import type {
  Library,
  LibraryAddFilesResult,
  LibraryId,
  LibraryItem,
  LibrarySummary,
  ProjectId,
} from "@t3tools/contracts";
import { projectColourVariable } from "@t3tools/shared/projectColour";
import {
  EllipsisIcon,
  FolderOpenIcon,
  LibraryIcon,
  PaletteIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { cn } from "~/lib/utils";
import { IconAction } from "../editor/IconAction";
import { ProjectSwatch } from "../ProjectSwatch";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Skeleton } from "../ui/skeleton";
import { Spinner } from "../ui/spinner";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { LibraryBrandSection } from "./LibraryBrandSection";
import { type LibraryItemActions, LibraryAudioRow, LibraryTemplateRow } from "./LibraryAudioRow";
import {
  addingLine,
  addSummary,
  type AddSummary,
  initialOf,
  itemsIn,
  LIBRARY_FILTERS,
  type LibraryFilter,
  type LibrarySection,
  projectCount,
  shows,
} from "./libraryModel";
import { useRovingFocus } from "./rovingFocus";
import {
  type ConfirmRequest,
  ConfirmDialog,
  LibraryDialog,
  type LibraryDialogMode,
  RenameItemDialog,
} from "./NewLibraryDialog";

export type LibrariesListState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly libraries: ReadonlyArray<LibrarySummary> }
  | { readonly _tag: "unavailable" };

export type ChosenLibraryState =
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly library: Library }
  | { readonly _tag: "unavailable" };

export interface LinkedProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly colour?: number | undefined;
}

/** What the page can do; each resolves true (or a result) when it worked, having said why if not. */
export interface LibrariesActions {
  readonly choose: (id: LibraryId) => void;
  readonly create: (input: { name: string; colour: string | null }) => Promise<boolean>;
  readonly rename: (id: LibraryId, name: string) => Promise<boolean>;
  readonly setColour: (id: LibraryId, colour: string) => Promise<boolean>;
  readonly delete: (id: LibraryId) => Promise<boolean>;
  readonly showInFinder: (id: LibraryId, item?: LibraryItem) => void;
  /** Absolute paths of dropped files; null in a web browser, which cannot give them. */
  readonly pathsOf: (files: ReadonlyArray<File>) => ReadonlyArray<string> | null;
  /** Files or folders picked in the desktop app's open panel; empty when cancelled. */
  readonly pick: (multiple: boolean) => Promise<ReadonlyArray<string>>;
  readonly addFiles: (
    id: LibraryId,
    paths: ReadonlyArray<string>,
    onProgress: (done: number, total: number) => void,
  ) => Promise<LibraryAddFilesResult | null>;
  readonly setBrandColours: (id: LibraryId, colours: ReadonlyArray<string>) => Promise<boolean>;
  readonly copyColour: (hex: string) => void;
  readonly renameItem: (id: LibraryId, item: LibraryItem, name: string) => Promise<boolean>;
  readonly removeItem: (id: LibraryId, item: LibraryItem) => Promise<boolean>;
  readonly relink: (id: LibraryId, item: LibraryItem, path: string) => Promise<boolean>;
  readonly openProject: (id: ProjectId) => void;
  /** Said when files are dropped in a web browser. */
  readonly refuseBrowserDrop: () => void;
  /** Says what just changed, with an Undo that puts it back. */
  readonly offerUndo: (title: string, undo: () => void) => void;
}

/** A library's own colour, or its slot in the theme's project colours when it has none. */
function libraryColour(library: Pick<LibrarySummary, "id" | "colour">): string {
  return library.colour ?? projectColourVariable({ id: library.id });
}

function LibraryMark(props: {
  readonly library: Pick<LibrarySummary, "id" | "name" | "colour">;
  readonly size?: "sm" | "md";
}) {
  const colour = libraryColour(props.library);
  // The colour tints the tile and its letter, mixed with the theme's card and text colours so the
  // letter reads in both themes whatever colour the library has (like the `label` badge).
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md border font-semibold",
        props.size === "sm" ? "size-6 text-xs" : "size-9 text-base",
      )}
      style={{
        backgroundColor: `color-mix(in srgb, ${colour} 28%, var(--color-card))`,
        borderColor: colour,
        color: `color-mix(in srgb, ${colour} 35%, var(--color-foreground))`,
      }}
    >
      {initialOf(props.library.name)}
    </span>
  );
}

function LibraryCards(props: {
  readonly libraries: ReadonlyArray<LibrarySummary>;
  readonly chosenId: LibraryId | null;
  readonly onChoose: (id: LibraryId) => void;
  readonly onNew: () => void;
}) {
  // Arrow keys move between cards; Tab stops once on the row (UX guide rule 13).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    const cards = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-library-card]")];
    const at = cards.indexOf(document.activeElement as HTMLElement);
    if (at === -1) return;
    event.preventDefault();
    cards[Math.min(cards.length - 1, Math.max(0, at + step))]?.focus();
  };
  return (
    <div
      role="list"
      aria-label="Libraries"
      className="flex gap-3 overflow-x-auto pb-1"
      onKeyDown={onKeyDown}
    >
      {props.libraries.map((library) => {
        const chosen = library.id === props.chosenId;
        return (
          <div role="listitem" key={library.id} className="shrink-0">
            <button
              type="button"
              data-library-card={library.id}
              aria-current={chosen ? "true" : undefined}
              tabIndex={
                chosen || (props.chosenId === null && library === props.libraries[0]) ? 0 : -1
              }
              onClick={() => props.onChoose(library.id)}
              className={cn(
                "flex w-52 items-center gap-3 rounded-lg border bg-card p-3 text-start outline-none hover:bg-accent/60",
                "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                // The chosen card is outlined in the foreground colour; focus is the ring (rule 14).
                chosen && "border-foreground bg-accent/50",
              )}
            >
              <LibraryMark library={library} />
              <span className="min-w-0 flex-1">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className="block truncate text-sm font-medium">{library.name}</span>
                    }
                  />
                  <TooltipPopup>{library.name}</TooltipPopup>
                </Tooltip>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {projectCount(library.linkedProjects.length)}
                  {library.missingCount > 0 && ` · ${library.missingCount} missing`}
                </span>
              </span>
            </button>
          </div>
        );
      })}
      <div role="listitem" className="shrink-0">
        <button
          type="button"
          data-library-card="new"
          tabIndex={-1}
          onClick={props.onNew}
          className="flex h-full min-h-15 w-44 items-center justify-center gap-2 rounded-lg border border-dashed p-3 text-sm text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <PlusIcon aria-hidden className="size-4" />
          New library
        </button>
      </div>
    </div>
  );
}

function LibraryMenu(props: {
  readonly library: Library;
  readonly canShowInFinder: boolean;
  readonly onRename: () => void;
  readonly onColour: () => void;
  readonly onShowInFinder: () => void;
  readonly onDelete: () => void;
}) {
  const label = `More for ${props.library.name}`;
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={label} />}>
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
          }
        />
        <TooltipPopup>{label}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end">
        <MenuItem onClick={props.onRename}>
          <PencilIcon aria-hidden />
          Rename
        </MenuItem>
        <MenuItem onClick={props.onColour}>
          <PaletteIcon aria-hidden />
          Change colour
        </MenuItem>
        {props.canShowInFinder && (
          <MenuItem onClick={props.onShowInFinder}>
            <FolderOpenIcon aria-hidden />
            Show in Finder
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={props.onDelete}>
          <Trash2Icon aria-hidden />
          Delete library
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function Section(props: {
  readonly title: string;
  readonly section: LibrarySection;
  readonly children: ReactNode;
}) {
  const id = `library-section-${props.section}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-sm font-semibold">
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

const SectionEmpty = (props: { readonly children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{props.children}</p>
);

function ChosenLibrary(props: {
  readonly library: Library;
  readonly linkedProjects: ReadonlyArray<ProjectId>;
  readonly projects: ReadonlyMap<ProjectId, LinkedProject>;
  readonly filter: LibraryFilter;
  readonly search: string;
  readonly canAddFiles: boolean;
  readonly playing: string | null;
  readonly onToggle: (item: LibraryItem) => void;
  readonly onEnded: (item: LibraryItem) => void;
  readonly itemActions: LibraryItemActions;
  readonly actions: LibrariesActions;
  /** Each library's colours as last shown, for an Undo pressed after later renders. */
  readonly coloursById: { readonly current: Map<LibraryId, ReadonlyArray<string>> };
}) {
  const { library, filter, search, coloursById } = props;
  const searching = search.trim() !== "";
  const logos = itemsIn(library, ["logo"], search);
  const fonts = itemsIn(library, ["font"], search);
  const templates = itemsIn(library, ["template"], search);
  const audio = itemsIn(library, ["music", "sound"], search);
  const linked = props.linkedProjects.map(
    (id): LinkedProject => props.projects.get(id) ?? { id, name: "A project on this Mac" },
  );
  const colourActions = {
    onCopyColour: props.actions.copyColour,
    onAddColour: (hex: string) =>
      library.brand.colours.includes(hex)
        ? Promise.resolve(true)
        : props.actions.setBrandColours(library.id, [...library.brand.colours, hex]),
    onRemoveColour: (hex: string) => {
      const before = library.brand.colours;
      void props.actions
        .setBrandColours(
          library.id,
          before.filter((colour) => colour !== hex),
        )
        .then((removed) => {
          if (!removed) return;
          props.actions.offerUndo(`Removed ${hex} from ${library.name}`, () => {
            // Put back only this colour, at its place, into the colours as they are by then.
            const now = [...(coloursById.current.get(library.id) ?? before)];
            if (now.includes(hex)) return;
            now.splice(Math.min(before.indexOf(hex), now.length), 0, hex);
            void props.actions.setBrandColours(library.id, now);
          });
        });
    },
  };
  const { ref: usedRef, ...usedKeys } = useRovingFocus<HTMLUListElement>("flow");
  const { ref: templateRef, ...templateKeys } = useRovingFocus<HTMLDivElement>("rows");
  const { ref: audioRef, ...audioKeys } = useRovingFocus<HTMLDivElement>("rows");
  const nothingFound =
    searching && logos.length + fonts.length + templates.length + audio.length === 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">Used by</h2>
        {linked.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No projects use this library yet. Choose it when you make a video project, or on a
            project's page.
          </p>
        ) : (
          <ul
            aria-label="Projects using this library"
            className="flex flex-wrap gap-2"
            ref={usedRef}
            {...usedKeys}
          >
            {linked.map((project) => (
              <li key={project.id}>
                <Button
                  size="sm"
                  variant="outline"
                  className="max-w-64"
                  onClick={() => props.actions.openProject(project.id)}
                >
                  <ProjectSwatch project={project} shape="folder" />
                  <span className="truncate">{project.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {nothingFound && (
        <p className="text-sm text-muted-foreground">
          Nothing in {library.name} matches "{search.trim()}".
        </p>
      )}
      {shows(filter, "brand") && !(searching && logos.length === 0 && fonts.length === 0) && (
        <Section title="Brand" section="brand">
          <LibraryBrandSection
            library={library}
            logos={logos}
            fonts={fonts}
            showAll={!searching}
            canFind={props.canAddFiles}
            itemActions={props.itemActions}
            colourActions={colourActions}
          />
        </Section>
      )}
      {shows(filter, "styles") && !searching && (
        <Section title="Styles" section="styles">
          <SectionEmpty>Styles you teach the assistant will show here.</SectionEmpty>
        </Section>
      )}
      {shows(filter, "templates") && !(searching && templates.length === 0) && (
        <Section title="After Effects templates" section="templates">
          {templates.length === 0 ? (
            <SectionEmpty>Drop After Effects templates (.aep or .mogrt) here.</SectionEmpty>
          ) : (
            <div
              role="list"
              aria-label="After Effects templates"
              className="flex flex-col"
              ref={templateRef}
              {...templateKeys}
            >
              {templates.map((item) => (
                <LibraryTemplateRow
                  key={item.id}
                  item={item}
                  canFind={props.canAddFiles}
                  actions={props.itemActions}
                />
              ))}
            </div>
          )}
        </Section>
      )}
      {shows(filter, "audio") && !(searching && audio.length === 0) && (
        <Section title="Music & sounds" section="audio">
          {audio.length === 0 ? (
            <SectionEmpty>Drop music or sound effects here.</SectionEmpty>
          ) : (
            <div
              role="list"
              aria-label="Music and sounds"
              className="flex flex-col"
              ref={audioRef}
              {...audioKeys}
            >
              {audio.map((item) => (
                <LibraryAudioRow
                  key={item.id}
                  libraryId={library.id}
                  item={item}
                  playing={props.playing === item.id}
                  onToggle={props.onToggle}
                  onEnded={props.onEnded}
                  canFind={props.canAddFiles}
                  actions={props.itemActions}
                />
              ))}
            </div>
          )}
        </Section>
      )}
    </div>
  );
}

function LoadingCards() {
  return (
    <div className="flex gap-3" role="status" aria-label="Loading libraries">
      {[0, 1, 2].map((index) => (
        <Skeleton key={index} className="h-15 w-52" />
      ))}
    </div>
  );
}

type AddingState =
  | {
      readonly _tag: "adding";
      readonly libraryName: string;
      readonly done: number;
      readonly total: number;
    }
  | { readonly _tag: "done"; readonly summary: AddSummary };

export function LibrariesView(props: {
  readonly list: LibrariesListState;
  readonly chosenId: LibraryId | null;
  readonly chosen: ChosenLibraryState;
  readonly projects: ReadonlyMap<ProjectId, LinkedProject>;
  /** False in a web browser: files can then be neither picked nor dropped. */
  readonly canAddFiles: boolean;
  readonly actions: LibrariesActions;
}) {
  const { actions } = props;
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<LibraryDialogMode | null>(null);
  const [renaming, setRenaming] = useState<LibraryItem | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [deleting, setDeleting] = useState<LibraryId | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [adding, setAdding] = useState<AddingState | null>(null);
  const [dragging, setDragging] = useState(false);

  const library = props.chosen._tag === "ready" ? props.chosen.library : null;
  const libraries = props.list._tag === "ready" ? props.list.libraries : [];
  // Who uses a library comes from the list, as its card's count does, so the two never disagree.
  const linkedTo = (id: LibraryId) =>
    libraries.find((entry) => entry.id === id)?.linkedProjects ??
    (library?.id === id ? library.linkedProjects : []);
  const busy = adding?._tag === "adding";
  // An Undo toast outlives the render that made it (and the chosen library), so it reads each
  // library's colours from here.
  const coloursById = useRef(new Map<LibraryId, ReadonlyArray<string>>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the shown colours for an Undo pressed after later renders
  useLayoutEffect(() => {
    if (library !== null) coloursById.current.set(library.id, library.brand.colours);
  });
  // Another library (chosen here, or by Back and Forward) stops what played and drops the last
  // add's summary; an add still running keeps its line.
  const [shownId, setShownId] = useState(props.chosenId);
  if (props.chosenId !== shownId) {
    setShownId(props.chosenId);
    setPlaying(null);
    if (adding?._tag === "done") setAdding(null);
  }
  // A row hidden by a filter or a search stops, so it doesn't start again when it comes back.
  const stopIfHidden = (nextFilter: LibraryFilter, nextSearch: string) => {
    if (playing === null || library === null) return;
    const audible =
      shows(nextFilter, "audio") &&
      itemsIn(library, ["music", "sound"], nextSearch).some((item) => item.id === playing);
    if (!audible) setPlaying(null);
  };
  const onToggle = (item: LibraryItem) =>
    setPlaying((current) => (current === item.id ? null : item.id));
  const onEnded = (item: LibraryItem) =>
    setPlaying((current) => (current === item.id ? null : current));

  const add = async (target: Library, paths: ReadonlyArray<string>) => {
    if (paths.length === 0) return;
    setAdding({ _tag: "adding", libraryName: target.name, done: 0, total: 0 });
    const result = await actions.addFiles(target.id, paths, (done, total) =>
      setAdding({ _tag: "adding", libraryName: target.name, done, total }),
    );
    setAdding(result === null ? null : { _tag: "done", summary: addSummary(target.name, result) });
  };

  const itemActions: LibraryItemActions = {
    onRename: setRenaming,
    onShowInFinder: (item) => library !== null && actions.showInFinder(library.id, item),
    onRemove: (item) => {
      if (library === null) return;
      setConfirm({
        title: `Remove ${item.name} from ${library.name}?`,
        description:
          "Its file is deleted from the library. Projects that already use it keep their copy.",
        confirmLabel: "Remove",
        onConfirm: async () => {
          if (playing === item.id) setPlaying(null);
          await actions.removeItem(library.id, item);
        },
      });
    },
    onFind: (item) => {
      if (library === null) return;
      void actions.pick(false).then(([path]) => {
        if (path !== undefined) void actions.relink(library.id, item, path);
      });
    },
  };

  const acceptsDrop = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!acceptsDrop(event) || library === null) return;
    event.preventDefault();
    if (!dragging) setDragging(true);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    if (!acceptsDrop(event) || library === null) return;
    event.preventDefault();
    // One add at a time: a second one would talk over the first's progress line.
    if (busy) return;
    const paths = actions.pathsOf([...event.dataTransfer.files]);
    if (paths === null) {
      actions.refuseBrowserDrop();
      return;
    }
    void add(library, paths);
  };

  // Built on every render, so an open confirm follows the list when it is read again.
  const deleteRequest = ((): ConfirmRequest | null => {
    const target = libraries.find((entry) => entry.id === deleting);
    if (target === undefined) return null;
    const names = target.linkedProjects.map((id) => ({
      id,
      name: props.projects.get(id)?.name ?? "A project on this Mac",
    }));
    return {
      title: `Delete ${target.name}?`,
      description:
        names.length === 0
          ? "No projects use it. Its logos, fonts, templates and music are deleted with it."
          : `Its logos, fonts, templates and music are deleted with it. ${names.length === 1 ? "This project" : `These ${names.length} projects`} will have no library; anything ${names.length === 1 ? "it" : "they"} already used stays in the project.`,
      list: names,
      confirmLabel: "Delete library",
      onConfirm: async () => {
        setPlaying(null);
        await actions.delete(target.id);
      },
    };
  })();

  const submitDialog = async (value: { name: string; colour: string | null }) => {
    if (dialog === null) return false;
    if (dialog.kind === "new") return actions.create(value);
    if (library === null) return false;
    if (dialog.kind === "rename") return actions.rename(library.id, value.name);
    return value.colour === null ? true : actions.setColour(library.id, value.colour);
  };
  const openNew = () =>
    setDialog({
      kind: "new",
      suggestedColour: null,
    });

  const body = (() => {
    if (props.list._tag === "loading") return <LoadingCards />;
    if (props.list._tag === "unavailable") {
      return (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Libraries aren't available</EmptyTitle>
            <EmptyDescription>
              They're kept on the Mac running the app, which isn't reachable right now.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      );
    }
    if (libraries.length === 0) {
      return (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LibraryIcon />
            </EmptyMedia>
            <EmptyTitle>No libraries yet</EmptyTitle>
            <EmptyDescription>
              A library keeps one brand's or client's things together: logos, colours, fonts,
              templates and music.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={openNew}>
              <PlusIcon aria-hidden />
              New library
            </Button>
          </EmptyContent>
        </Empty>
      );
    }
    return (
      <>
        <LibraryCards
          libraries={libraries}
          chosenId={props.chosenId}
          onChoose={(id) => {
            setPlaying(null);
            actions.choose(id);
          }}
          onNew={openNew}
        />
        {props.chosen._tag === "loading" && props.chosenId !== null && (
          <div className="flex flex-col gap-3" role="status" aria-label="Loading library">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-24 w-full" />
          </div>
        )}
        {props.chosen._tag === "unavailable" && (
          <p className="text-sm text-muted-foreground">
            That library could not be read. It may have been deleted; choose another.
          </p>
        )}
        {library !== null && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <LibraryMark library={library} size="sm" />
              <h2 className="min-w-0 truncate text-base font-semibold">{library.name}</h2>
              <LibraryMenu
                library={library}
                canShowInFinder={props.canAddFiles}
                onRename={() => setDialog({ kind: "rename", name: library.name })}
                onColour={() =>
                  setDialog({ kind: "colour", name: library.name, colour: library.colour ?? null })
                }
                onShowInFinder={() => actions.showInFinder(library.id)}
                onDelete={() => setDeleting(library.id)}
              />
              <ToggleGroup
                aria-label="Show"
                size="sm"
                className="ms-auto"
                value={[filter]}
                onValueChange={(next) => {
                  const value = LIBRARY_FILTERS.find((entry) => entry.id === next[0]);
                  if (value === undefined) return;
                  stopIfHidden(value.id, searchOpen ? search : "");
                  setFilter(value.id);
                }}
              >
                {LIBRARY_FILTERS.map((entry) => (
                  <Toggle key={entry.id} value={entry.id}>
                    {entry.label}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
            {adding !== null && <AddingLine state={adding} onDismiss={() => setAdding(null)} />}
            <ChosenLibrary
              library={library}
              linkedProjects={linkedTo(library.id)}
              projects={props.projects}
              filter={filter}
              search={searchOpen ? search : ""}
              canAddFiles={props.canAddFiles}
              playing={playing}
              onToggle={onToggle}
              onEnded={onEnded}
              itemActions={itemActions}
              actions={actions}
              coloursById={coloursById}
            />
          </>
        )}
      </>
    );
  })();

  return (
    <div
      className="scrollbar-gutter-both relative flex min-h-0 flex-1 flex-col overflow-y-auto"
      data-dragging={dragging}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 pt-6 pb-12">
        <header className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold">Libraries</h1>
            <p className="text-sm text-muted-foreground">
              One library per brand or client. Each project links to one library and uses only
              what's in it.
            </p>
          </div>
          {library !== null && (
            <div className="flex items-center gap-2">
              {searchOpen ? (
                <div className="flex items-center gap-1">
                  <Input
                    autoFocus
                    aria-label={`Search ${library.name}`}
                    placeholder={`Search ${library.name}`}
                    className="w-56"
                    value={search}
                    onChange={(event) => {
                      stopIfHidden(filter, event.target.value);
                      setSearch(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setSearch("");
                        setSearchOpen(false);
                      }
                    }}
                  />
                  <IconAction
                    label="Close search"
                    shortcut="Esc"
                    onClick={() => {
                      setSearch("");
                      setSearchOpen(false);
                    }}
                  >
                    <XIcon aria-hidden />
                  </IconAction>
                </div>
              ) : (
                <IconAction label={`Search ${library.name}`} onClick={() => setSearchOpen(true)}>
                  <SearchIcon aria-hidden />
                </IconAction>
              )}
              <AddButton
                library={library}
                canAddFiles={props.canAddFiles}
                busy={busy}
                onAdd={() => void actions.pick(true).then((paths) => add(library, paths))}
              />
            </div>
          )}
        </header>
        {body}
      </div>
      {dragging && library !== null && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-xl border-2 border-dashed border-ring bg-background/80 text-sm font-medium"
        >
          {busy
            ? "Still adding files. Drop these when that's done."
            : `Drop to add to ${library.name}`}
        </div>
      )}
      <LibraryDialog mode={dialog} onSubmit={submitDialog} onClose={() => setDialog(null)} />
      <RenameItemDialog
        name={renaming?.name ?? null}
        onSubmit={(name) =>
          renaming === null || library === null
            ? Promise.resolve(false)
            : actions.renameItem(library.id, renaming, name)
        }
        onClose={() => setRenaming(null)}
      />
      <ConfirmDialog
        request={confirm ?? deleteRequest}
        onClose={() => {
          setConfirm(null);
          setDeleting(null);
        }}
      />
    </div>
  );
}

function AddButton(props: {
  readonly library: Library;
  readonly canAddFiles: boolean;
  readonly busy: boolean;
  readonly onAdd: () => void;
}) {
  const label = `Add to ${props.library.name}`;
  const button = (
    <Button
      variant="default"
      className="max-w-72"
      disabled={!props.canAddFiles || props.busy}
      onClick={props.onAdd}
    >
      <UploadIcon aria-hidden />
      <span className="truncate">{label}</span>
    </Button>
  );
  if (props.canAddFiles) return button;
  return (
    <Tooltip>
      {/* A disabled button gets no pointer events, so the tooltip sits on a wrapper. */}
      <TooltipTrigger render={<span tabIndex={0} aria-label={`${label}: use the desktop app`} />}>
        {button}
      </TooltipTrigger>
      <TooltipPopup>Use the desktop app to add files to a library.</TooltipPopup>
    </Tooltip>
  );
}

/** A big folder can refuse hundreds of files; the line names a few and counts the rest. */
const NOT_ADDED_SHOWN = 5;

function AddingLine(props: { readonly state: AddingState; readonly onDismiss: () => void }) {
  if (props.state._tag === "adding") {
    const { done, total, libraryName } = props.state;
    return (
      <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner aria-hidden />
        <span>{addingLine(libraryName, total)}</span>
        {total > 0 && (
          <span className="tabular-nums">
            {done} of {total}
          </span>
        )}
      </div>
    );
  }
  const { summary } = props.state;
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border bg-card p-3 text-sm">
      <div className="min-w-0 flex-1">
        <p>{summary.line}</p>
        {summary.notAdded.length > 0 && (
          <ul aria-label="Not added" className="mt-1 space-y-0.5 text-muted-foreground">
            {summary.notAdded.slice(0, NOT_ADDED_SHOWN).map((entry) => (
              <li key={entry.path} className="break-words">
                <span className="font-medium text-foreground">{entry.name}</span>: {entry.reason}
              </li>
            ))}
            {summary.notAdded.length > NOT_ADDED_SHOWN && (
              <li>And {summary.notAdded.length - NOT_ADDED_SHOWN} more.</li>
            )}
          </ul>
        )}
      </div>
      <IconAction label="Dismiss" onClick={props.onDismiss}>
        <XIcon aria-hidden />
      </IconAction>
    </div>
  );
}
