// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The editor's sidebar (S7V-148), shown instead of T3 Code's in the s7video build: New video
// project, Search, Projects and Libraries, then pinned projects and the latest chats from every
// project. T3 Code's sidebar (Sidebar.tsx) stays for code-only builds and the Developer setting.
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import {
  FolderKanbanIcon,
  LibraryIcon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import {
  useEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { openCommandPalette, isCommandPaletteOpen } from "../../commandPaletteBus";
import { useComposerDraftStore } from "../../composerDraftStore";
import { isElectron } from "../../env";
import { useProjectPin } from "../../hooks/useProjectGroupUpdate";
import { useClientSettings } from "../../hooks/useSettings";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useThreadRouteTarget } from "../../hooks/useThreadRouteTarget";
import {
  resolveShortcutCommand,
  shortcutLabelForCommand,
  threadJumpIndexFromCommand,
  threadTraversalDirectionFromCommand,
} from "../../keybindings";
import { attachSidebarTree } from "../../lib/sidebarTree";
import { isTerminalFocused } from "../../lib/terminalFocus";
import { readLocalApi } from "../../localApi";
import { isModelPickerOpen } from "../../modelPickerVisibility";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import {
  useAllEnvironmentProjectSnapshotsReady,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useThreadShell,
} from "../../state/entities";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useUiStateStore } from "../../uiStateStore";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams, resolveActiveThreadRouteRef } from "../../threadRoutes";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import {
  hasUnseenCompletion,
  resolveAdjacentThreadId,
  resolveSidebarRowThreadId,
  resolveSidebarThreadStatus,
  resolveThreadLastVisitedAt,
} from "../Sidebar.logic";
import { ProjectSwatch } from "../ProjectSwatch";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Skeleton } from "../ui/skeleton";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  EDITOR_SIDEBAR_PATHS,
  RECENTS_PAGE_SIZE,
  pageRecentChats,
  projectKeyOf,
  recentChatKey,
  selectPinnedProjects,
  selectRecentChats,
} from "./EditorSidebar.logic";
import { SidebarChromeHeader } from "./SidebarChrome";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";

function failureToast(title: string, error: unknown) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : "Something went wrong.",
    }),
  );
}

function SectionLabel(props: { readonly id: string; readonly children: string }) {
  return (
    <div
      id={props.id}
      className="px-2.5 pt-3 pb-1 text-2xs font-medium tracking-wide text-sidebar-muted-foreground uppercase"
    >
      {props.children}
    </div>
  );
}

function EditorNav() {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const searchShortcut = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };
  // S7V-149 replaces the palette's add-project flow with the New video project dialog.
  const startNewVideoProject = () => {
    closeOnMobile();
    openCommandPalette({ open: "add-project" });
  };
  // S7V-152 replaces the palette with search across every chat.
  const openSearch = () => {
    closeOnMobile();
    openCommandPalette();
  };
  return (
    <SidebarMenu aria-label="Go to">
      <SidebarMenuItem>
        <SidebarMenuButton onClick={startNewVideoProject}>
          <PlusIcon />
          <span>New video project</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          onClick={openSearch}
          aria-label={searchShortcut ? `Search (${searchShortcut})` : "Search"}
        >
          <SearchIcon />
          <span className="flex-1">Search</span>
          {searchShortcut ? <Kbd aria-hidden>{searchShortcut}</Kbd> : null}
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          isActive={pathname === "/projects" || pathname === "/projects/"}
          render={<Link to={EDITOR_SIDEBAR_PATHS.projects} onClick={closeOnMobile} />}
        >
          <FolderKanbanIcon />
          <span>Projects</span>
        </SidebarMenuButton>
        <span className="absolute inset-y-0 right-0.5 flex items-center opacity-0 transition-opacity group-hover/menu-item:opacity-100 group-focus-within/menu-item:opacity-100">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label="New video project"
                  size="icon-sm"
                  variant="ghost-muted"
                  onClick={startNewVideoProject}
                />
              }
            >
              <PlusIcon />
            </TooltipTrigger>
            <TooltipPopup side="right">New video project</TooltipPopup>
          </Tooltip>
        </span>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          isActive={pathname === EDITOR_SIDEBAR_PATHS.libraries}
          render={<Link to={EDITOR_SIDEBAR_PATHS.libraries} onClick={closeOnMobile} />}
        >
          <LibraryIcon />
          <span>Libraries</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function PinnedProjectRow(props: {
  readonly group: SidebarProjectSnapshot;
  readonly canUnpin: boolean;
  readonly onOpen: (group: SidebarProjectSnapshot) => void;
  readonly onUnpin: (group: SidebarProjectSnapshot) => void;
}) {
  const { group } = props;
  const rowId = `pinned:${group.projectKey}`;
  const swatchProjectId = group.memberProjects[0]?.id ?? group.id;
  return (
    <li className="group/pinned-row relative">
      <div
        role="treeitem"
        tabIndex={-1}
        data-sidebar-row={rowId}
        aria-label={`${group.displayName}, project`}
        className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2.5 text-sm text-sidebar-foreground outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => props.onOpen(group)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onOpen(group);
          }
        }}
      >
        <ProjectSwatch projectId={swatchProjectId} />
        <span className="min-w-0 flex-1 truncate" dir={textDirection(group.displayName)}>
          {group.displayName}
        </span>
        {props.canUnpin ? (
          <span className="flex shrink-0 items-center opacity-0 transition-opacity group-hover/pinned-row:opacity-100 group-focus-within/pinned-row:opacity-100">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={`Unpin ${group.displayName}`}
                    size="icon-sm"
                    variant="ghost-muted"
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onUnpin(group);
                    }}
                  />
                }
              >
                <PinOffIcon />
              </TooltipTrigger>
              <TooltipPopup side="right">Unpin project</TooltipPopup>
            </Tooltip>
          </span>
        ) : null}
      </div>
    </li>
  );
}

function PinnedProjects() {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const groups = useSidebarProjectGroups();
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const pinned = selectPinnedProjects(groups);
  if (pinned.length === 0) return null;
  const openProject = (group: SidebarProjectSnapshot) => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({ to: "/projects/$projectKey", params: { projectKey: group.projectKey } });
  };
  return (
    <SidebarGroup>
      <SectionLabel id="editor-sidebar-pinned">Pinned</SectionLabel>
      <ul
        ref={attachSidebarTree}
        role="tree"
        aria-labelledby="editor-sidebar-pinned"
        className="flex flex-col gap-0.5"
      >
        {pinned.map((group) => (
          <PinnedProjectRow
            key={group.projectKey}
            group={group}
            canUnpin={canPinProjectGroup(group)}
            onOpen={openProject}
            onUnpin={(target) => setProjectGroupPinned(target, false)}
          />
        ))}
      </ul>
    </SidebarGroup>
  );
}

type ChatState = "working" | "needs-you" | "new-reply" | null;

const CHAT_STATE_LABEL: Record<Exclude<ChatState, null>, string> = {
  working: "Working",
  "needs-you": "Needs your answer",
  "new-reply": "New reply",
};

function chatState(thread: EnvironmentThreadShell, lastVisitedAt: string | undefined): ChatState {
  const status = resolveSidebarThreadStatus(thread);
  if (status === "working" || status === "waiting") return "working";
  if (status === "approval" || status === "input" || status === "request") return "needs-you";
  return hasUnseenCompletion({ ...thread, lastVisitedAt }) ? "new-reply" : null;
}

function RecentChatRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly projectName: string;
  readonly isActive: boolean;
  readonly isRenaming: boolean;
  readonly onOpen: (threadRef: ScopedThreadRef) => void;
  readonly onMenu: (threadRef: ScopedThreadRef, position: { x: number; y: number }) => void;
  readonly onStartRename: (threadRef: ScopedThreadRef) => void;
  readonly onCommitRename: (threadRef: ScopedThreadRef, title: string, original: string) => void;
  readonly onCancelRename: () => void;
}) {
  const threadRef = scopeThreadRef(props.thread.environmentId, props.thread.id);
  // The list holds still while a chat streams; the live shell re-renders this row only.
  const thread = useThreadShell(threadRef) ?? props.thread;
  const key = scopedThreadKey(threadRef);
  const localLastVisitedAt = useUiStateStore((store) => store.threadLastVisitedAtById[key]);
  const state = chatState(
    thread,
    resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt),
  );
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const openMenuAt = (event: ReactMouseEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    props.onMenu(threadRef, { x: rect.left, y: rect.bottom + 4 });
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      props.onOpen(threadRef);
    } else if (event.key === "F2" && canOperate) {
      event.preventDefault();
      props.onStartRename(threadRef);
    }
  };
  if (props.isRenaming) {
    return (
      <li className="flex h-8 items-center gap-2 px-2.5">
        <ProjectSwatch projectId={thread.projectId} />
        <input
          autoFocus
          dir="auto"
          aria-label="Chat name"
          defaultValue={thread.title}
          className="min-w-0 flex-1 rounded-sm bg-transparent text-sm text-sidebar-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) =>
            props.onCommitRename(threadRef, event.currentTarget.value, thread.title)
          }
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") event.currentTarget.blur();
            else if (event.key === "Escape") props.onCancelRename();
          }}
        />
      </li>
    );
  }
  return (
    <li className="group/recent-row relative">
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              role="treeitem"
              tabIndex={-1}
              data-sidebar-row={key}
              data-recent-chat={key}
              aria-current={props.isActive ? "page" : undefined}
              aria-label={`${thread.title}, in ${props.projectName}${state ? `, ${CHAT_STATE_LABEL[state]}` : ""}`}
              className={cn(
                "flex h-8 cursor-pointer items-center gap-2 rounded-md px-2.5 text-sm text-sidebar-foreground outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                props.isActive && "bg-sidebar-row-selected font-medium",
              )}
              onClick={() => props.onOpen(threadRef)}
              onKeyDown={onKeyDown}
              onContextMenu={(event) => {
                event.preventDefault();
                props.onMenu(threadRef, { x: event.clientX, y: event.clientY });
              }}
            />
          }
        >
          <ProjectSwatch projectId={thread.projectId} />
          <span className="min-w-0 flex-1 truncate" dir={textDirection(thread.title)}>
            {thread.title}
          </span>
          {thread.pinnedAt != null ? (
            <PinIcon aria-hidden className="size-3 shrink-0 text-sidebar-muted-foreground" />
          ) : null}
          {state ? (
            <span
              aria-hidden
              data-chat-state={state}
              className={cn(
                "size-1.5 shrink-0 rounded-full group-hover/recent-row:hidden group-focus-within/recent-row:hidden",
                state === "working" && "bg-info-foreground",
                state === "needs-you" && "bg-warning-foreground",
                state === "new-reply" && "bg-success-foreground",
              )}
            />
          ) : null}
          <span className="hidden shrink-0 items-center group-hover/recent-row:flex group-focus-within/recent-row:flex">
            <Button
              aria-label={`More for ${thread.title}`}
              aria-haspopup="menu"
              size="icon-sm"
              variant="ghost-muted"
              onClick={(event) => {
                event.stopPropagation();
                openMenuAt(event);
              }}
            >
              <MoreHorizontalIcon />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipPopup side="right">
          <div className="max-w-72">
            <div className="font-medium break-words">{thread.title}</div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <ProjectSwatch projectId={thread.projectId} className="size-2.5" />
              {props.projectName}
            </div>
          </div>
        </TooltipPopup>
      </Tooltip>
    </li>
  );
}

function RecentChats() {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const projects = useProjects();
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const ready = useAllEnvironmentProjectSnapshotsReady();
  const confirmThreadArchive = useClientSettings((settings) => settings.confirmThreadArchive);
  const { pinThread, confirmAndUnpinThread, archiveThread } = useThreadActions();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const routeTarget = useThreadRouteTarget();
  const routeDraft = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const [visibleCount, setVisibleCount] = useState(RECENTS_PAGE_SIZE);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);

  const projectByKey = new Map<string, (typeof projects)[number]>(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const chats = selectRecentChats({
    threads,
    projectKeys: new Set(projectByKey.keys()),
    delegatedUnderParent,
  });
  const routeRef = resolveActiveThreadRouteRef(routeTarget, routeDraft);
  // A subagent's chat highlights the chat it belongs to.
  const activeKey =
    routeRef === null
      ? null
      : scopedThreadKey(
          scopeThreadRef(
            routeRef.environmentId,
            resolveSidebarRowThreadId(routeRef.threadId, routeRef.environmentId, threads),
          ),
        );
  const { shown, hiddenCount } = pageRecentChats({ chats, visibleCount, activeKey });
  const orderedKeys = shown.map(recentChatKey);

  const openChat = (threadRef: ScopedThreadRef) => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };

  // Next and previous chat, and Mod+1..9, walk the chats as listed, as in T3 Code's sidebar.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window keydown for chat navigation shortcuts over the listed chats
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || isCommandPaletteOpen() || isModelPickerOpen())
        return;
      const command = resolveShortcutCommand(event, keybindings, {
        platform: navigator.platform,
        context: {
          terminalFocus: isTerminalFocused(),
          modelPickerOpen: isModelPickerOpen(),
          isWeb: !isElectron,
          isDesktop: isElectron,
        },
      });
      const direction = threadTraversalDirectionFromCommand(command);
      const jumpIndex = threadJumpIndexFromCommand(command ?? "");
      const targetKey =
        direction !== null
          ? resolveAdjacentThreadId({
              threadIds: orderedKeys,
              currentThreadId: activeKey,
              direction,
            })
          : jumpIndex !== null
            ? (orderedKeys[jumpIndex] ?? null)
            : null;
      const target =
        targetKey === null ? undefined : shown.find((chat) => recentChatKey(chat) === targetKey);
      if (target === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(target.environmentId, target.id)),
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeKey, keybindings, orderedKeys, router, shown]);

  const commitRename = (threadRef: ScopedThreadRef, title: string, original: string) => {
    setRenamingKey(null);
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      toastManager.add({ type: "warning", title: "A chat needs a name" });
      return;
    }
    if (trimmed === original) return;
    void updateThreadMetadata({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, title: trimmed },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        failureToast("Couldn't rename the chat", squashAtomCommandFailure(result));
      }
    });
  };

  const showMenu = (threadRef: ScopedThreadRef, position: { x: number; y: number }) => {
    void (async () => {
      const api = readLocalApi();
      const thread = chats.find((chat) => recentChatKey(chat) === scopedThreadKey(threadRef));
      if (!api || !thread) return;
      if (!readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope)) {
        failureToast("Can't change this chat", new Error("This connection can't change chats."));
        return;
      }
      const pinned = thread.pinnedAt != null;
      const clicked = await settlePromise(() =>
        api.contextMenu.show(
          [
            { id: "rename" as const, label: "Rename chat", icon: "pencil" },
            pinned
              ? { id: "unpin" as const, label: "Unpin chat", icon: "pin-off" }
              : { id: "pin" as const, label: "Pin chat", icon: "pin" },
            {
              id: "archive" as const,
              label: "Archive chat",
              icon: "archive",
              separatorBefore: true,
            },
          ],
          position,
        ),
      );
      if (clicked._tag === "Failure" || clicked.value === null) return;
      switch (clicked.value) {
        case "rename":
          setRenamingKey(scopedThreadKey(threadRef));
          return;
        case "pin":
        case "unpin": {
          const result = await (clicked.value === "pin"
            ? pinThread(threadRef)
            : confirmAndUnpinThread(threadRef));
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            failureToast(
              clicked.value === "pin" ? "Couldn't pin the chat" : "Couldn't unpin the chat",
              squashAtomCommandFailure(result),
            );
          }
          return;
        }
        case "archive": {
          if (confirmThreadArchive) {
            const confirmed = await settlePromise(() =>
              api.dialogs.confirm(`Archive the chat "${thread.title}"?`),
            );
            if (confirmed._tag === "Failure" || !confirmed.value) return;
          }
          const result = await archiveThread(threadRef);
          if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
            failureToast("Couldn't archive the chat", squashAtomCommandFailure(result));
          }
          return;
        }
      }
    })();
  };

  return (
    <SidebarGroup>
      <SectionLabel id="editor-sidebar-recents">Recents</SectionLabel>
      {!ready && chats.length === 0 ? (
        <div aria-hidden className="flex flex-col gap-2 px-2.5 py-1">
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : chats.length === 0 ? (
        <p className="px-2.5 py-1 text-sm text-sidebar-muted-foreground">
          Your chats will show here.
        </p>
      ) : (
        <>
          <ul
            ref={attachSidebarTree}
            role="tree"
            aria-labelledby="editor-sidebar-recents"
            className="flex flex-col gap-0.5"
          >
            {shown.map((thread) => {
              const key = recentChatKey(thread);
              const project = projectByKey.get(projectKeyOf(thread));
              return (
                <RecentChatRow
                  key={key}
                  thread={thread}
                  projectName={project?.isScratch ? "No project" : (project?.title ?? "")}
                  isActive={key === activeKey}
                  isRenaming={key === renamingKey}
                  onOpen={openChat}
                  onMenu={showMenu}
                  onStartRename={(threadRef) => setRenamingKey(scopedThreadKey(threadRef))}
                  onCommitRename={commitRename}
                  onCancelRename={() => setRenamingKey(null)}
                />
              );
            })}
          </ul>
          {hiddenCount > 0 ? (
            <div className="px-0.5 pt-1">
              <Button
                size="compact"
                variant="ghost-muted"
                onClick={() => setVisibleCount((count) => count + RECENTS_PAGE_SIZE)}
              >
                Show more
              </Button>
            </div>
          ) : null}
        </>
      )}
    </SidebarGroup>
  );
}

function EditorSidebarFooter() {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  return (
    <SidebarFooter>
      <SidebarProviderUpdatePill />
      <SidebarUpdateArchitectureWarning />
      <SidebarMenu className="flex-row items-center">
        <SidebarMenuItem className="shrink-0">
          <Tooltip>
            <TooltipTrigger
              render={
                <SidebarMenuButton
                  aria-label="Settings"
                  size="icon"
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                    void router.navigate({ to: "/settings" });
                  }}
                >
                  <SettingsIcon />
                </SidebarMenuButton>
              }
            />
            <TooltipPopup side="top">Settings</TooltipPopup>
          </Tooltip>
        </SidebarMenuItem>
        <SidebarThreadUndoNotice />
        <SidebarUpdatePill />
      </SidebarMenu>
    </SidebarFooter>
  );
}

export default function EditorSidebar() {
  return (
    <>
      <SidebarChromeHeader isElectron={isElectron} />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1]">
            <EditorNav />
          </SidebarGroup>
        }
      >
        <PinnedProjects />
        <RecentChats />
      </SidebarContent>
      <EditorSidebarFooter />
    </>
  );
}
