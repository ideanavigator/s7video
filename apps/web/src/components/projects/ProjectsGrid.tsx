// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Projects page (S7V-149, PRD-005 §5.1): a card per video project with a frame of its latest
 * cut, its length, version, chats, library and last change, sorted by Recent or Name. It is also
 * the start page while no chat is open.
 */
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  LibraryIcon,
  MessageSquareIcon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { useId, useState } from "react";

import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useProjectPin } from "../../hooks/useProjectGroupUpdate";
import { shortcutLabelForCommand } from "../../keybindings";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerKeybindingsAtom } from "../../state/server";
import {
  refreshVideoProjects,
  useFreshVideoProjectSummaries,
  useLibraries,
} from "../../state/videoProjects";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import { openSearch } from "../search/searchStore";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { openNewVideoProjectDialog } from "./newVideoProjectDialogStore";
import { useOpenProjectEditor, useVideoProjectCards, type VideoProjectCard } from "./projectData";
import { ProjectPoster } from "./ProjectPoster";
import { SAMPLE_CLIP_CREDIT, useSampleClipPath, useSampleClipProject } from "./sampleClip";
import {
  formatLength,
  plural,
  type ProjectSort,
  sortProjectCards,
  versionAndChats,
} from "./projects.logic";

const SORT_LABELS: Record<ProjectSort, string> = { recent: "Recent", name: "Name" };
const SKELETON_CARDS = 4;
const COMMENT_STRIPS = 3;
const SORT_KEY = "t3code:projects-sort";
const ProjectSortSchema = Schema.Literals(["recent", "name"]);

/** Four columns at 1440 wide, three at 1180, with the sidebar open. */
const GRID_CLASS = "grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-5";

export function ProjectsPage() {
  const cards = useVideoProjectCards();
  const environmentId = usePrimaryEnvironmentId();
  useFreshVideoProjectSummaries(environmentId);
  const [sort, setSort] = useLocalStorage<ProjectSort, ProjectSort>(
    SORT_KEY,
    "recent",
    ProjectSortSchema,
  );
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const searchShortcut = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  const contentArea = workspaceAreaProps("home", 1, "Projects");
  const hasProjects = cards._tag !== "ready" || cards.value.length > 0;

  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto bg-background">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-8 pt-10 pb-12 lg:px-16">
          <header className="flex flex-wrap items-center gap-3">
            <h1 className="min-w-0 flex-1 font-semibold text-3xl tracking-tight">Projects</h1>
            {hasProjects ? (
              <>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        size="icon"
                        variant="ghost-muted"
                        aria-label={searchShortcut ? `Search (${searchShortcut})` : "Search"}
                        onClick={openSearch}
                      />
                    }
                  >
                    <SearchIcon />
                  </TooltipTrigger>
                  <TooltipPopup>
                    {searchShortcut ? `Search (${searchShortcut})` : "Search"}
                  </TooltipPopup>
                </Tooltip>
                <Select
                  value={sort}
                  onValueChange={(value) => {
                    if (value === "recent" || value === "name") setSort(value);
                  }}
                >
                  <SelectTrigger aria-label="Sort projects" size="sm" variant="ghost">
                    <SelectValue>{SORT_LABELS[sort]}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="recent">Recent</SelectItem>
                    <SelectItem value="name">Name</SelectItem>
                  </SelectPopup>
                </Select>
                <Button onClick={openNewVideoProjectDialog}>
                  <PlusIcon />
                  New video project
                </Button>
              </>
            ) : null}
          </header>
          {cards._tag === "loading" ? (
            <ul aria-label="Loading projects" className={GRID_CLASS}>
              {Array.from({ length: SKELETON_CARDS }, (_, index) => (
                <li key={index} className="flex flex-col gap-2 rounded-xl border p-0">
                  <Skeleton shape="card" className="aspect-video w-full" />
                  <div className="flex flex-col gap-2 p-3">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </li>
              ))}
            </ul>
          ) : cards._tag === "unavailable" ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>Couldn't load your projects</EmptyTitle>
                <EmptyDescription>
                  Check that the app is still running, then try again.
                </EmptyDescription>
                {environmentId === null ? null : (
                  <div className="mt-4 flex justify-center">
                    <Button variant="outline" onClick={() => refreshVideoProjects(environmentId)}>
                      <RefreshCwIcon />
                      Try again
                    </Button>
                  </div>
                )}
              </EmptyHeader>
            </Empty>
          ) : cards.value.length === 0 ? (
            <NoProjectsYet environmentId={environmentId} />
          ) : (
            <ProjectCards cards={sortProjectCards(cards.value, sort)} />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

function NoProjectsYet(props: { readonly environmentId: EnvironmentId | null }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No projects yet.</EmptyTitle>
        <EmptyDescription>
          Start a video project, then tell the assistant what to make.
        </EmptyDescription>
        {props.environmentId === null ? (
          <div className="mt-5 flex justify-center gap-2">
            <NewVideoProjectButton />
          </div>
        ) : (
          <StartActions environmentId={props.environmentId} />
        )}
      </EmptyHeader>
    </Empty>
  );
}

function NewVideoProjectButton() {
  return (
    <Button onClick={openNewVideoProjectDialog}>
      <PlusIcon />
      New video project
    </Button>
  );
}

/**
 * New video project, and Try a sample clip when this copy of the app has the sample (S7V-147
 * AC-12): a project from the short talk the app ships, opened on its first chat.
 */
function StartActions(props: { readonly environmentId: EnvironmentId }) {
  const samplePath = useSampleClipPath(props.environmentId);
  const makeSampleProject = useSampleClipProject(props.environmentId);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const trySample = async (path: string) => {
    setBusy(true);
    setFailure(null);
    await makeSampleProject(path)
      .then(setFailure)
      .finally(() => setBusy(false));
  };
  return (
    <>
      <div className="mt-5 flex justify-center gap-2">
        <NewVideoProjectButton />
        {samplePath === null ? null : (
          <Button variant="outline" disabled={busy} onClick={() => void trySample(samplePath)}>
            {busy ? <Spinner aria-hidden /> : <PlayIcon />}
            Try a sample clip
          </Button>
        )}
      </div>
      {failure !== null ? (
        <p role="alert" className="mt-3 text-destructive-foreground text-sm">
          {failure}
        </p>
      ) : samplePath === null ? null : (
        <p className="mt-3 text-muted-foreground text-xs">Sample clip: {SAMPLE_CLIP_CREDIT}</p>
      )}
    </>
  );
}

function ProjectCards(props: { readonly cards: ReadonlyArray<VideoProjectCard> }) {
  const environmentId = usePrimaryEnvironmentId();
  const libraries = useLibraries(environmentId);
  const libraryNames = new Map(
    (libraries._tag === "ready" ? libraries.value : []).map(
      (library) => [library.id, library.name] as const,
    ),
  );
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const openEditor = useOpenProjectEditor();
  const withComments = props.cards
    .filter((card) => card.summary.openComments > 0)
    .toSorted((left, right) => right.lastChangeAt - left.lastChangeAt)
    .slice(0, COMMENT_STRIPS);
  return (
    <>
      <ul aria-label="Projects" className={GRID_CLASS}>
        {props.cards.map((card) => (
          <ProjectCardItem
            key={card.group.projectKey}
            card={card}
            libraryName={
              card.summary.libraryId === null
                ? null
                : (libraryNames.get(card.summary.libraryId) ?? null)
            }
            canPin={canPinProjectGroup(card.group)}
            onPin={(pinned) => setProjectGroupPinned(card.group, pinned)}
          />
        ))}
      </ul>
      {withComments.length > 0 ? (
        <ul aria-label="Comments waiting" className="flex flex-col gap-2">
          {withComments.map((card) => (
            <li
              key={card.group.projectKey}
              className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
            >
              <MessageSquareIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">
                  {plural(card.summary.openComments, "comment")} waiting
                </span>{" "}
                on {card.name}
                {card.summary.currentVersion === undefined
                  ? ""
                  : ` v${card.summary.currentVersion}`}
              </span>
              <Button
                size="sm"
                variant="outline"
                aria-label={`Open ${card.name} to see its comments`}
                onClick={() => void openEditor(card.projectRef)}
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function ProjectCardItem(props: {
  readonly card: VideoProjectCard;
  readonly libraryName: string | null;
  readonly canPin: boolean;
  readonly onPin: (pinned: boolean) => void;
}) {
  const { card } = props;
  const pinLabel = card.pinned ? `Unpin ${card.name}` : `Pin ${card.name}`;
  const detailsId = useId();
  return (
    <li
      className="group/card relative flex flex-col overflow-hidden rounded-xl border bg-card shadow-xs/5 transition-shadow after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:content-[''] hover:shadow-sm has-[>a:focus-visible]:after:ring-2 has-[>a:focus-visible]:after:ring-inset has-[>a:focus-visible]:after:ring-ring"
      data-project-card={card.group.projectKey}
    >
      <Link
        to="/projects/$projectKey"
        params={{ projectKey: card.group.projectKey }}
        className="flex flex-col outline-none"
        aria-label={card.name}
        aria-describedby={detailsId}
      >
        <ProjectPoster
          project={card.group}
          projectRef={card.projectRef}
          hasPicture={card.summary.hasPicture}
        >
          {card.summary.durationMs > 0 ? (
            <span className="absolute right-2 bottom-2 rounded bg-black/70 px-1.5 py-0.5 font-medium text-white text-xs tabular-nums">
              {formatLength(card.summary.durationMs)}
            </span>
          ) : null}
        </ProjectPoster>
        <span className="flex flex-col gap-1 p-3">
          <span className="truncate font-medium text-sm">{card.name}</span>
          <span id={detailsId} className="flex items-center gap-2 text-muted-foreground text-xs">
            <span className="min-w-0 flex-1 truncate">
              {versionAndChats(card.summary, card.chatCount)}
            </span>
            <span className="shrink-0">
              {formatRelativeTimeLabel(new Date(card.lastChangeAt).toISOString())}
            </span>
          </span>
          {props.libraryName === null ? null : (
            <span className="mt-1 inline-flex max-w-full items-center gap-1.5 self-start rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground text-xs">
              <LibraryIcon aria-hidden className="size-3 shrink-0" />
              <span className="truncate">{props.libraryName}</span>
            </span>
          )}
        </span>
      </Link>
      {props.canPin ? (
        <span
          className={cn(
            // Its own ring on a backing, so pin focus never reads as card focus on any picture.
            "absolute top-1 left-1 z-20 rounded-lg p-1 has-[>button:focus-visible]:bg-background has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-inset has-[>button:focus-visible]:ring-ring",
            card.pinned
              ? null
              : "opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100",
          )}
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="secondary"
                  aria-label={pinLabel}
                  aria-pressed={card.pinned}
                  onClick={() => props.onPin(!card.pinned)}
                />
              }
            >
              <PinIcon className={card.pinned ? "fill-current" : undefined} />
            </TooltipTrigger>
            <TooltipPopup>{card.pinned ? "Unpin project" : "Pin project"}</TooltipPopup>
          </Tooltip>
        </span>
      ) : null}
    </li>
  );
}
