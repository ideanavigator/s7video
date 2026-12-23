// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Search (S7V-152): every chat from every project, newest first and grouped by day, each tagged
// with its project; typing finds chats by title or by what was said in them, projects by name and
// clips by file name. The editor shell mounts it and sends the sidebar's Search row and ⌘K here;
// T3 Code's command palette keeps its own search for code-only builds and the Developer setting.
import { useAtomValue } from "@effect/atom-react";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  deriveLogicalProjectKeyFromSettings,
  derivePhysicalProjectKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  threadSearchSubject,
  type EnvironmentThreadSearchMatch,
} from "@t3tools/client-runtime/state/thread-search";
import type { EnvironmentId, MediaSearchMatch, ScopedProjectRef } from "@t3tools/contracts";
import {
  findSearchTokenRanges,
  foldSearchQuery,
  rankMessageMatches,
} from "@t3tools/shared/paletteSearch";
import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import { useRouter } from "@tanstack/react-router";
import {
  AudioLinesIcon,
  ChevronDownIcon,
  FilmIcon,
  FolderIcon,
  ImageIcon,
  MessageSquareIcon,
} from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState, type ReactNode } from "react";

import { useEditorShell } from "../../editorShell";
import { useClientSettings } from "../../hooks/useSettings";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  buildPhysicalToLogicalProjectKeyMap,
  type SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import {
  useAllEnvironmentProjectSnapshotsReady,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
} from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useVideoProjectSummaries } from "../../state/videoProjects";
import { useMediaSearch, type EnvironmentMediaMatch } from "../../state/mediaSearch";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { findForMessageMatch, openThreadFindOnQuery } from "../chat/threadFindStore";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../CommandPalette.logic";
import { CommandPaletteContent } from "../CommandPaletteContent";
import { CommandPaletteResults } from "../CommandPaletteResults";
import { useConnectedThreadSearch } from "../CommandPaletteThreadItems";
import { requestEditorMedia } from "../editor/editorMediaRequest";
import { ProjectSwatch } from "../ProjectSwatch";
import { HighlightedSearchText } from "../ThreadSearchMatch";
import { Button } from "../ui/button";
import { CommandDialog, CommandDialogPopup } from "../ui/command";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { Skeleton } from "../ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  chatActivityAt,
  groupByDay,
  newestChatOf,
  rankChatResults,
  rankProjectResults,
  selectSearchChats,
  SEARCH_PAGE_SIZE,
  type SearchFilter,
} from "./searchGrouping";
import { closeSearch, searchOpener, useSearchMount, useSearchStore } from "./searchStore";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";

const FILTERS: ReadonlyArray<{ readonly value: SearchFilter; readonly label: string }> = [
  { value: "chats", label: "Chats" },
  { value: "projects", label: "Projects" },
  { value: "media", label: "Media" },
];
const ALL_PROJECTS = "all";
const MORE_VALUE = "search:more";

const NOUN: Record<SearchFilter, string> = { chats: "chats", projects: "projects", media: "media" };

/**
 * Search in the editor shell. It is mounted beside the command palette, not inside its dialog:
 * Base UI treats a dialog inside another as nested and drops its backdrop, which also closes it on
 * a click outside.
 */
export function EditorShellSearch() {
  return useEditorShell() ? <SearchDialog /> : null;
}

function SearchDialog() {
  useSearchMount();
  const open = useSearchStore((state) => state.open);
  const session = useSearchStore((state) => state.session);
  // The session in which a result opened something: the destination owns focus then, not the
  // opener. Keyed by session, so the next open returns focus to its own opener again.
  const navigatedSession = useRef<number | null>(null);
  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeSearch();
      }}
    >
      {open ? (
        <CommandDialogPopup
          aria-label="Search"
          className="max-w-2xl overflow-hidden"
          // Shortcuts that stand down while the palette is open stand down for Search too.
          data-command-palette="true"
          data-testid="search-dialog"
          // Opaque, whatever the glass setting: grey text over a picture showing through falls
          // under 4.5:1 in the light theme.
          style={{ "--glass-opacity": "100%" } as CSSProperties}
          finalFocus={() => {
            if (navigatedSession.current === session) return false;
            return searchOpener() ?? true;
          }}
          onBackdropPointerDown={closeSearch}
        >
          <SearchContent
            key={session}
            onNavigate={() => {
              navigatedSession.current = session;
              closeSearch();
            }}
          />
        </CommandDialogPopup>
      ) : null}
    </CommandDialog>
  );
}

/** A name that may be cut short, whole in a tooltip. */
function WholeName(props: {
  readonly name: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={props.className} />}>
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.name}</TooltipPopup>
    </Tooltip>
  );
}

function ProjectTag(props: {
  readonly project: EnvironmentProject | SidebarProjectSnapshot | undefined;
  readonly name: string;
  readonly offline?: boolean;
}) {
  return (
    <span
      className="flex max-w-[40%] min-w-0 shrink-0 items-center gap-1.5 text-xs text-muted-foreground in-data-active:text-foreground in-data-highlighted:text-foreground in-[[data-slot=command-item]:hover]:text-foreground"
      data-search-project={props.name}
    >
      {props.project ? <ProjectSwatch project={props.project} className="size-2.5" /> : null}
      <WholeName name={props.name} className="truncate">
        {props.name}
      </WholeName>
      {props.offline ? <span className="shrink-0">· Not connected</span> : null}
    </span>
  );
}

/** The row's time, shown while the row is hovered or chosen with the keys. */
function HoverTime(props: { readonly label: string }) {
  if (props.label.length === 0) return null;
  return (
    // Invisible, not hidden, so the title keeps its width as the highlight moves.
    <span className="invisible min-w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground in-data-active:visible in-data-active:text-foreground in-data-highlighted:visible in-data-highlighted:text-foreground in-[[data-slot=command-item]:hover]:visible in-[[data-slot=command-item]:hover]:text-foreground">
      {props.label}
    </span>
  );
}

function MessageExcerpt(props: {
  readonly source: "user" | "assistant";
  readonly snippet: string;
  readonly query: string;
}) {
  return (
    <span className="block truncate text-xs text-muted-foreground in-data-active:text-foreground in-data-highlighted:text-foreground in-[[data-slot=command-item]:hover]:text-foreground">
      <span>{props.source === "user" ? "You:" : "Assistant:"}</span>{" "}
      <HighlightedSearchText
        text={props.snippet}
        ranges={findSearchTokenRanges(props.snippet, props.query)}
      />
    </span>
  );
}

function mediaIcon(kind: MediaSearchMatch["kind"]) {
  if (kind === "audio") return <AudioLinesIcon className={ITEM_ICON_CLASS} />;
  if (kind === "image") return <ImageIcon className={ITEM_ICON_CLASS} />;
  return <FilmIcon className={ITEM_ICON_CLASS} />;
}

/** Calls `onVisible` when its row scrolls into view, so reaching the end of the list loads more. */
function LoadMoreSentinel(props: { readonly onVisible: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const onVisible = useStableCallback(props.onVisible);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes whether the end of the list is on screen (a DOM fact outside React)
  useEffect(() => {
    const element = ref.current;
    if (element === null || typeof IntersectionObserver === "undefined") return;
    // The first answer only says where the row starts; scrolling it into view is what loads more.
    let first = true;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      if (visible && !first) onVisible();
      first = false;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onVisible]);
  return <span ref={ref} aria-hidden className="size-0" />;
}

function SearchContent(props: { readonly onNavigate: () => void }) {
  const router = useRouter();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  // Held through streaming ticks, as the sidebar's lists are: a reply being written does not
  // redraw Search.
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projects = useProjects();
  const videoProjects = useVideoProjectSummaries(primaryEnvironmentId);
  // The editor shell's projects are video projects: a code project has no project page there,
  // only T3 Code's Settings (S7V-149). Unreadable summaries list them all, as a project page does.
  const groups = useSidebarProjectGroups().filter(
    (group) =>
      !group.archived &&
      (videoProjects._tag !== "ready" ||
        group.memberProjects.some(
          (member) =>
            member.environmentId === primaryEnvironmentId && videoProjects.value.has(member.id),
        )),
  );
  const ready = useAllEnvironmentProjectSnapshotsReady();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchFilter>("chats");
  const [projectFilterKey, setProjectFilterKey] = useState<string>(ALL_PROJECTS);
  const [visibleCount, setVisibleCount] = useState(SEARCH_PAGE_SIZE);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  // Relative times and day groups hold still while Search is open.
  const [now] = useState(() => Date.now());

  const connectedIds: ReadonlyArray<EnvironmentId> = environments
    .filter((environment) => environment.connection.phase === "connected")
    .map((environment) => environment.environmentId);
  const connected = new Set(connectedIds);
  const projectByKey = new Map<string, EnvironmentProject>(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const projectFilter =
    projectFilterKey === ALL_PROJECTS
      ? null
      : (groups.find((group) => group.projectKey === projectFilterKey) ?? null);
  const within: ReadonlyArray<ScopedProjectRef> | null = projectFilter?.memberProjectRefs ?? null;
  const withinKeys =
    within === null ? null : new Set(within.map((ref) => `${ref.environmentId}:${ref.projectId}`));
  const trimmed = query.trim();
  const folded = foldSearchQuery(query);
  const browsing = folded.length === 0;

  const everyChat = selectSearchChats({
    threads,
    projectKeys: new Set(projectByKey.keys()),
    delegatedUnderParent,
    within: null,
  });
  const chats =
    withinKeys === null
      ? everyChat
      : everyChat.filter((chat) => withinKeys.has(`${chat.environmentId}:${chat.projectId}`));

  // Chats the server leaves out of the shell (older settled ones) load in pages as the list
  // reaches its end, the same pages T3 Code's Settled shelf reads.
  const olderShelf = useOlderSettledShelf({
    scopes: connectedIds.flatMap((environmentId): OlderSettledScope[] => {
      if (within === null) return [{ environmentId, projectIds: null }];
      const projectIds = within.flatMap((ref) =>
        ref.environmentId === environmentId ? [ref.projectId] : [],
      );
      return projectIds.length === 0 ? [] : [{ environmentId, projectIds }];
    }),
    expanded: filter === "chats" && browsing,
    visibleCount: visibleCount + 1,
  });
  const listedChats = chats.filter(olderShelf.isListed);
  useOlderSettledShelfGrowth(olderShelf, listedChats);

  const messageSearch = useConnectedThreadSearch(
    filter === "chats" ? query : "",
    within?.map((ref) => ref.projectId),
  );
  const projectPageKeys = buildPhysicalToLogicalProjectKeyMap({
    projects,
    settings: groupingSettings,
    primaryEnvironmentId,
  });
  const projectPageKeyOf = (project: EnvironmentProject) =>
    projectPageKeys.get(derivePhysicalProjectKey(project)) ??
    deriveLogicalProjectKeyFromSettings(project, groupingSettings);

  const navigate = (go: () => void) => {
    props.onNavigate();
    go();
  };
  const openChat = (thread: EnvironmentThreadShell, match?: EnvironmentThreadSearchMatch) =>
    navigate(() => {
      void router
        .navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
        })
        .then(() => {
          if (match === undefined) return;
          openThreadFindOnQuery(
            scopedThreadKey(scopeThreadRef(match.environmentId, match.threadId)),
            findForMessageMatch(match, messageSearch.query),
          );
        });
    });
  const openProject = (projectKey: string) =>
    navigate(() => {
      void router.navigate({ to: "/projects/$projectKey", params: { projectKey } });
    });
  const openMedia = (match: EnvironmentMediaMatch) => {
    const project = projectByKey.get(`${match.environmentId}:${match.projectId}`);
    const chat = newestChatOf(everyChat, match);
    if (chat === undefined) {
      // No chat holds an Editor to show the clip in; the project page is the way in.
      if (project !== undefined) openProject(projectPageKeyOf(project));
      return;
    }
    navigate(() => {
      const threadRef = scopeThreadRef(chat.environmentId, chat.id);
      void router
        .navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) })
        .then(() => {
          useRightPanelStore.getState().openEditor(threadRef, chat.projectId);
          // Asked only now, so the Editor of the chat Search left cannot take it on the way out.
          requestEditorMedia({
            projectKey: scopedProjectKey({
              environmentId: match.environmentId,
              projectId: match.projectId,
            }),
            mediaId: match.mediaId,
          });
          // Opening the panel asks to focus its first control; the clip's row replaces that ask.
          requestWorkspaceFocus({
            area: "panel",
            selector: `#editor-tabpanel-media [data-media-id="${CSS.escape(match.mediaId)}"]`,
          });
        });
    });
  };

  const chatItem = (
    thread: EnvironmentThreadShell,
    titleRanges: ReadonlyArray<{ readonly start: number; readonly end: number }>,
    match?: EnvironmentThreadSearchMatch,
  ): CommandPaletteActionItem => {
    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
    const activityAt = chatActivityAt(thread);
    return {
      kind: "action",
      value: `chat:${thread.environmentId}:${thread.id}`,
      searchTerms: [],
      title: (
        <WholeName name={thread.title}>
          <HighlightedSearchText text={thread.title} ranges={titleRanges} />
        </WholeName>
      ),
      searchTitle: thread.title,
      icon: <MessageSquareIcon className={ITEM_ICON_CLASS} />,
      ...(match
        ? {
            description: (
              <MessageExcerpt
                source={match.source}
                snippet={match.snippet}
                query={messageSearch.query}
              />
            ),
          }
        : {}),
      titleTrailingContent: (
        <>
          <HoverTime
            label={
              Number.isFinite(activityAt)
                ? formatRelativeTimeLabel(new Date(activityAt).toISOString(), now)
                : ""
            }
          />
          <ProjectTag
            project={project}
            name={project?.title ?? "Project"}
            offline={!connected.has(thread.environmentId)}
          />
        </>
      ),
      run: async () => openChat(thread, match),
    };
  };

  const moreItem = (
    label: string,
    onMore: () => void,
    options: { readonly onScroll: boolean } = { onScroll: true },
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: MORE_VALUE,
    searchTerms: [],
    title: (
      <span className="text-muted-foreground">
        {label}
        {options.onScroll ? <LoadMoreSentinel onVisible={onMore} /> : null}
      </span>
    ),
    icon: <ChevronDownIcon className={ITEM_ICON_CLASS} />,
    keepOpen: true,
    run: async () => onMore(),
  });

  // Scrolling to the row and choosing it can both ask; they ask for the same page.
  const nextCount = visibleCount + SEARCH_PAGE_SIZE;
  const showNextPage = () => setVisibleCount((count) => Math.max(count, nextCount));

  // Chats and projects; Media's rows come from the media search below.
  const listGroups = (() => {
    if (filter === "media") return [];
    if (filter === "chats" && browsing) {
      const shown = listedChats.slice(0, visibleCount);
      const dayGroups = groupByDay(shown, chatActivityAt, now).map((group) => ({
        value: `day:${group.key}`,
        label: group.label,
        items: group.items.map((thread) => chatItem(thread, [])),
      }));
      const hasMore =
        listedChats.length > visibleCount ||
        olderShelf.loading ||
        olderShelf.failed ||
        olderShelf.unloadedCount(chats) > 0;
      if (hasMore && dayGroups.length > 0) {
        dayGroups.push({
          value: "more",
          label: "",
          items: [
            olderShelf.failed
              ? moreItem("Couldn't load older chats. Try again", olderShelf.retry, {
                  onScroll: false,
                })
              : moreItem(olderShelf.loading ? "Loading older chats…" : "Show older chats", () => {
                  // One page at a time: the next waits until the chats asked for have loaded.
                  if (!olderShelf.loading) showNextPage();
                }),
          ],
        });
      }
      return dayGroups;
    }
    if (filter === "chats") {
      const subjects = new Map(
        chats.map((chat) => [
          `${chat.environmentId}:${chat.id}`,
          threadSearchSubject(
            chat,
            projectByKey.get(`${chat.environmentId}:${chat.projectId}`)?.title,
          ),
        ]),
      );
      const hits = rankMessageMatches(
        messageSearch.matches,
        (match) => subjects.get(`${match.environmentId}:${match.threadId}`),
        foldSearchQuery(messageSearch.query),
        now,
        { picks: false },
      );
      const results = rankChatResults({ chats, query, messageHits: hits });
      const shown = results.slice(0, visibleCount);
      const items = shown.map((result) =>
        chatItem(result.chat, result.titleRanges, result.message),
      );
      if (results.length > visibleCount) {
        items.push(moreItem("Show more chats", showNextPage));
      }
      return items.length === 0 ? [] : [{ value: "chats", label: "Chats", items }];
    }
    if (filter === "projects") {
      const items = rankProjectResults(
        groups.map((group) => ({ group, title: group.displayName })),
        query,
      ).map(({ project: { group }, ranges }): CommandPaletteActionItem => ({
        kind: "action",
        value: `project:${group.projectKey}`,
        searchTerms: [],
        title: (
          <WholeName name={group.displayName}>
            <HighlightedSearchText text={group.displayName} ranges={ranges} />
          </WholeName>
        ),
        searchTitle: group.displayName,
        icon: <ProjectSwatch project={group} shape="folder" />,
        run: async () => openProject(group.projectKey),
      }));
      return items.length === 0 ? [] : [{ value: "projects", label: "Projects", items }];
    }
    return [];
  })();

  const searchingMessages = filter === "chats" && !browsing && messageSearch.isPending;
  // A typed query that finds nothing here also asks Media, so the empty state can point there.
  const nothingHere =
    filter !== "media" && !browsing && !searchingMessages && listGroups.length === 0;
  const media = useMediaSearch({
    enabled: filter === "media" || nothingHere,
    environmentIds: connectedIds,
    query,
    within,
  });

  const mediaGroups = (() => {
    const items = media.matches.map((match): CommandPaletteActionItem => {
      const project = projectByKey.get(`${match.environmentId}:${match.projectId}`);
      return {
        kind: "action",
        value: `media:${match.environmentId}:${match.projectId}:${match.mediaId}`,
        searchTerms: [],
        title: (
          <WholeName name={match.label}>
            <HighlightedSearchText
              text={match.label}
              ranges={folded.length === 0 ? [] : findSearchTokenRanges(match.label, query)}
            />
          </WholeName>
        ),
        searchTitle: match.label,
        icon: mediaIcon(match.kind),
        titleTrailingContent: <ProjectTag project={project} name={project?.title ?? "Project"} />,
        run: async () => openMedia(match),
      };
    });
    return items.length === 0 ? [] : [{ value: "media", label: "Media", items }];
  })();
  const resultGroups = filter === "media" ? mediaGroups : listGroups;

  const loading =
    (filter === "chats" && browsing && !ready && chats.length === 0) ||
    (filter === "media" && media.isLoading && media.matches.length === 0);

  // What the other kinds hold for this query, for the empty state's way forward. Chats count by
  // title here, as their message search runs only under Chats.
  const elsewhere = browsing
    ? []
    : [
        {
          filter: "chats" as const,
          count: rankChatResults({ chats, query, messageHits: [] }).length,
          one: "chat",
          many: "chats",
        },
        {
          filter: "projects" as const,
          count: rankProjectResults(
            groups.map((group) => ({ group, title: group.displayName })),
            query,
          ).length,
          one: "project",
          many: "projects",
        },
        {
          filter: "media" as const,
          count: media.isLoading ? 0 : media.matches.length,
          one: "file",
          many: "files",
        },
      ].filter((kind) => kind.filter !== filter && kind.count > 0);

  const mediaFailed = filter === "media" && media.failed;
  const emptyMessage = mediaFailed
    ? "Couldn't search media. Check that the app is up to date, then try again."
    : browsing
      ? filter === "chats"
        ? projectFilter
          ? `No chats in ${projectFilter.displayName} yet.`
          : "Your chats from every project will show here. Start one with New video project."
        : filter === "projects"
          ? "No projects yet. Start one with New video project."
          : projectFilter
            ? `No media in ${projectFilter.displayName} yet. Drop a clip into one of its chats to add it.`
            : "No media in your projects yet. Drop a clip into a chat to add it."
      : // Until every message search answers, nothing is said not to match.
        searchingMessages
        ? "Searching chats…"
        : `No ${NOUN[filter]} match “${trimmed}”.`;

  const changeFilter = (next: SearchFilter) => {
    setFilter(next);
    setVisibleCount(SEARCH_PAGE_SIZE);
    setHighlighted(null);
  };
  const changeProjectFilter = (next: string) => {
    setProjectFilterKey(next);
    setVisibleCount(SEARCH_PAGE_SIZE);
    setHighlighted(null);
  };

  return (
    <CommandPaletteContent
      aria-label="Search"
      autoHighlight="always"
      footerActionLabel="Open"
      footerTrailing={
        searchingMessages ? (
          <span className="text-muted-foreground text-xs">Searching chats…</span>
        ) : filter === "media" && media.truncated ? (
          <span className="text-muted-foreground text-xs">
            Showing the first matches. Type more to narrow them.
          </span>
        ) : null
      }
      inputAccessory={
        // Projects lists projects, so a one-project filter has nothing to narrow there.
        filter === "projects" ? undefined : (
          <div className="absolute inset-y-0 end-3 flex items-center">
            <ProjectFilterMenu
              groups={groups}
              value={projectFilterKey}
              current={projectFilter}
              onChange={changeProjectFilter}
            />
          </div>
        )
      }
      inputProps={{
        placeholder: "Search chats, projects and media…",
        className: "*:data-[slot=autocomplete-input]:pe-44!",
      }}
      mode="none"
      onItemHighlighted={(value) => {
        setHighlighted(typeof value === "string" ? value : null);
      }}
      onValueChange={(value) => {
        setQuery(value);
        setVisibleCount(SEARCH_PAGE_SIZE);
        setHighlighted(null);
      }}
      panelSize="tall-list"
      testId="search"
      value={query}
    >
      <div className="flex items-center gap-2 px-3 pt-1 pb-2">
        {/* The plain look keeps the names not chosen at full contrast; sm is 28 px on desktop. */}
        <ToggleGroup
          aria-label="Show"
          size="sm"
          variant="default"
          value={[filter]}
          onValueChange={(values) => {
            const next = values.at(-1);
            if (next === "chats" || next === "projects" || next === "media") changeFilter(next);
          }}
        >
          {FILTERS.map((option) => (
            <ToggleGroupItem key={option.value} value={option.value}>
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {loading ? (
        <div aria-label="Loading" role="status" className="flex flex-col gap-3 px-4 py-3">
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : resultGroups.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-sm text-muted-foreground">
          <p data-testid="search-empty">{emptyMessage}</p>
          {!searchingMessages && elsewhere.length > 0 ? (
            <>
              <p data-testid="search-elsewhere">
                {elsewhere
                  .map(
                    (kind) =>
                      `${kind.count} ${kind.count === 1 ? kind.one : kind.many} ${
                        kind.count === 1 ? "matches" : "match"
                      } in ${FILTERS.find((option) => option.value === kind.filter)?.label}.`,
                  )
                  .join(" ")}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {elsewhere.map((kind) => (
                  <Button
                    key={kind.filter}
                    size="sm"
                    variant="outline"
                    onClick={() => changeFilter(kind.filter)}
                  >
                    Look in {FILTERS.find((option) => option.value === kind.filter)?.label}
                  </Button>
                ))}
              </div>
            </>
          ) : null}
          {projectFilter !== null && filter !== "projects" && !searchingMessages && !mediaFailed ? (
            <Button size="sm" variant="outline" onClick={() => changeProjectFilter(ALL_PROJECTS)}>
              Search all projects
            </Button>
          ) : null}
        </div>
      ) : (
        <CommandPaletteResults
          groups={resultGroups}
          highlightedItemValue={highlighted}
          isActionsOnly={false}
          keybindings={keybindings}
          onExecuteItem={(item) => {
            if (item.kind !== "action") return;
            void item.run();
          }}
        />
      )}
    </CommandPaletteContent>
  );
}

function ProjectFilterMenu(props: {
  readonly groups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly value: string;
  readonly current: SidebarProjectSnapshot | null;
  readonly onChange: (value: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="compact"
            variant="outline"
            aria-label={props.current ? `Only ${props.current.displayName}` : "All projects"}
          />
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {props.current ? (
            <ProjectSwatch project={props.current} className="size-2.5" />
          ) : (
            <FolderIcon aria-hidden />
          )}
          {props.current ? (
            <WholeName name={props.current.displayName} className="max-w-28 truncate">
              {props.current.displayName}
            </WholeName>
          ) : (
            <span>All projects</span>
          )}
        </span>
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="max-h-80">
        <MenuRadioGroup value={props.value} onValueChange={(value) => props.onChange(value)}>
          <MenuRadioItem value={ALL_PROJECTS} closeOnClick>
            <span className="flex items-center gap-2">
              <FolderIcon aria-hidden className="size-3.5" />
              All projects
            </span>
          </MenuRadioItem>
          {props.groups.map((group) => (
            <MenuRadioItem key={group.projectKey} value={group.projectKey} closeOnClick>
              <span className="flex min-w-0 items-center gap-2">
                <ProjectSwatch project={group} className="size-2.5" />
                <span className="truncate">{group.displayName}</span>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
