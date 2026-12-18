// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A video project's page (S7V-149, PRD-005 §5.1): ‹ All projects, its name and one-line
 * description, a box that starts a new chat here, the project's chats, and a side panel with what
 * the chats share: the latest cut, Media and the linked library.
 */
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { getThreadSortTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type {
  EditVersion,
  LibraryId,
  MediaAsset,
  ScopedProjectRef,
  VideoProjectSummary,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpIcon,
  AudioLinesIcon,
  ChevronLeftIcon,
  EllipsisIcon,
  FilmIcon,
  LibraryIcon,
  MessageSquareIcon,
  PaperclipIcon,
  PinIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import { useProjectVersions } from "../../editor/editStore";
import { useCanRevealFiles } from "../../editor/exportFiles";
import { isElectron } from "../../env";
import { useProjectGroupUpdate, useProjectPin } from "../../hooks/useProjectGroupUpdate";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { readLocalApi } from "../../localApi";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useMediaLibrary } from "../../state/media";
import { readEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  refreshVideoProjects,
  useLibraries,
  useLibrary,
  useFreshVideoProjectSummaries,
  useVideoProjectSummaries,
  videoProjectEnvironment,
} from "../../state/videoProjects";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { explanationOf } from "../editor/mediaErrorExplanation";
import { type LibraryChoice, LibraryPicker, LibrarySwatch } from "../libraries/LibraryPicker";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { footagePicking } from "./footagePicking";
import { useImportFootage, useOpenProjectEditor, useProjectChats } from "./projectData";
import { useFollowVideoProjectEdits } from "../../editor/videoProjectLayout";
import { mediaFileName } from "../editor/mediaImportByPath";
import { formatMediaLength } from "../editor/mediaTimecode";
import { ProjectPoster } from "./ProjectPoster";
import { chatSummaryLine, formatLength, plural } from "./projects.logic";
import { useStartProjectChat } from "./useStartProjectChat";
import {
  AuthOrchestrationOperateScope,
  VIDEO_PROJECT_DESCRIPTION_MAX,
  VIDEO_PROJECT_NAME_MAX,
} from "@t3tools/contracts";

const MEDIA_SHOWN = 3;

export function ProjectPage(props: {
  readonly group: SidebarProjectSnapshot;
  readonly projectRef: ScopedProjectRef;
}) {
  const { group, projectRef } = props;
  const summaries = useVideoProjectSummaries(projectRef.environmentId);
  const summary =
    summaries._tag === "ready" ? (summaries.value.get(projectRef.projectId) ?? null) : null;
  const contentArea = workspaceAreaProps("home", 1, group.displayName);
  useFollowVideoProjectEdits(projectRef);
  useFreshVideoProjectSummaries(projectRef.environmentId);
  const newChatId = useId();
  // Lives here so the no-chats examples can fill the new-chat box.
  const [draft, setDraft] = useState("");
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto bg-background">
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)_20rem] items-start gap-8 px-8 pt-8 pb-12 lg:px-12 xl:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="flex min-w-0 flex-col gap-6">
            <ProjectHeader group={group} projectRef={projectRef} summary={summary} />
            <NewChatBox
              projectRef={projectRef}
              name={group.displayName}
              id={newChatId}
              text={draft}
              onText={setDraft}
            />
            <ProjectChats
              group={group}
              projectRef={projectRef}
              onExample={(example) => {
                setDraft(example);
                document.getElementById(`${newChatId}-prompt`)?.focus();
              }}
            />
          </div>
          <aside aria-label="Project" className="flex flex-col gap-4">
            {summaries._tag === "unavailable" ? (
              <p className="rounded-xl border p-4 text-muted-foreground text-sm">
                Couldn't read this project's cut, media or library. Try again in a moment.
              </p>
            ) : summary === null ? (
              <Skeleton shape="card" className="aspect-video w-full" />
            ) : (
              <>
                <LatestCut group={group} projectRef={projectRef} summary={summary} />
                <ProjectMedia projectRef={projectRef} />
                <ProjectLibrary projectRef={projectRef} libraryId={summary.libraryId} />
              </>
            )}
          </aside>
        </div>
      </div>
    </SidebarInset>
  );
}

/** Shown when the address names no project, or one that isn't a video project. */
export function ProjectNotFound() {
  return (
    <SidebarInset role="main" className="h-dvh min-h-0 overflow-hidden">
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <Empty className="flex-1">
        <EmptyHeader>
          <EmptyTitle>This project isn't here</EmptyTitle>
          <EmptyDescription>It may have been archived or removed.</EmptyDescription>
          <div className="mt-4 flex justify-center">
            <Button variant="outline" render={<Link to="/projects" />}>
              <ChevronLeftIcon />
              All projects
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

function ProjectHeader(props: {
  readonly group: SidebarProjectSnapshot;
  readonly projectRef: ScopedProjectRef;
  readonly summary: VideoProjectSummary | null;
}) {
  const { group, projectRef, summary } = props;
  const navigate = useNavigate();
  const { updateProjectGroup } = useProjectGroupUpdate();
  const { canPinProjectGroup, setProjectGroupPinned } = useProjectPin();
  const setDescription = useAtomCommand(videoProjectEnvironment.setDescription, {
    reportFailure: false,
  });
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const canReveal =
    useCanRevealFiles(projectRef.environmentId) && window.desktopBridge !== undefined;
  const canChange = readEnvironmentScope(projectRef.environmentId, AuthOrchestrationOperateScope);
  const [renaming, setRenaming] = useState(false);
  const [describing, setDescribing] = useState(false);
  const description = summary?.description ?? "";
  const moreId = useId();
  const descriptionId = useId();
  // Closing an edit with Enter or Escape returns focus where it started (the description, or ⋯
  // for Rename); one that closed because focus moved to another control leaves it there.
  const stopDescribing = (refocus: boolean) => {
    setDescribing(false);
    if (refocus) requestAnimationFrame(() => document.getElementById(descriptionId)?.focus());
  };
  const stopRenaming = (refocus: boolean) => {
    setRenaming(false);
    if (refocus) requestAnimationFrame(() => document.getElementById(moreId)?.focus());
  };

  const rename = async (title: string, refocus: boolean) => {
    stopRenaming(refocus);
    const trimmed = title.trim();
    if (trimmed.length === 0 || trimmed === group.displayName) return;
    await updateProjectGroup(
      group.memberProjects,
      { title: trimmed },
      "Couldn't rename the project",
    );
  };
  const describe = async (text: string, refocus: boolean) => {
    stopDescribing(refocus);
    const trimmed = text.trim();
    if (trimmed === description) return;
    const result = await setDescription({
      environmentId: projectRef.environmentId,
      input: { projectId: projectRef.projectId, description: trimmed },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "Couldn't save the description",
        description: explanationOf(result),
      });
      return;
    }
    refreshVideoProjects(projectRef.environmentId);
  };
  const showInFinder = async () => {
    const result = await openInEditor({
      environmentId: projectRef.environmentId,
      input: { cwd: group.workspaceRoot, editor: "file-manager", reveal: true },
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: "Couldn't show the project in Finder" });
    }
  };
  const archive = async () => {
    const confirmed =
      (await readLocalApi()?.dialogs.confirm(
        `Archive ${group.displayName}? It leaves Projects; its chats stay in Recents and its files stay where they are.`,
        { confirmLabel: "Archive" },
      )) ?? false;
    if (!confirmed) return;
    const result = await updateProjectGroup(
      group.memberProjects,
      { archived: true },
      "Couldn't archive the project",
    );
    if (result._tag !== "Success") return;
    void navigate({ to: "/projects" });
    const members = group.memberProjects;
    const id = toastManager.add({
      type: "success",
      title: `Archived ${group.displayName}`,
      actionProps: {
        children: "Undo",
        onClick: () => {
          toastManager.close(id);
          // Projects leaves an archived project out of its summaries, so ask for them again.
          void updateProjectGroup(
            members,
            { archived: false },
            "Couldn't bring the project back",
          ).then(() => refreshVideoProjects(projectRef.environmentId));
        },
      },
    });
  };

  return (
    <header className="flex flex-col gap-2">
      <Link
        to="/projects"
        className="-mx-1 inline-flex min-h-7 items-center gap-1 self-start rounded-sm px-1 text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronLeftIcon aria-hidden className="size-4" />
        All projects
      </Link>
      <div className="flex items-center gap-2">
        {renaming ? (
          <InlineEdit
            label="Project name"
            maxLength={VIDEO_PROJECT_NAME_MAX}
            limitMessage={`Names can be up to ${VIDEO_PROJECT_NAME_MAX} characters.`}
            initial={group.displayName}
            size="lg"
            onDone={(value, refocus) => void rename(value, refocus)}
            onCancel={() => stopRenaming(true)}
          />
        ) : (
          <h1 className="min-w-0 flex-1 break-words font-semibold text-3xl tracking-tight">
            {group.displayName}
          </h1>
        )}
        {canPinProjectGroup(group) ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon"
                  variant="ghost-muted"
                  aria-label={
                    group.pinned ? `Unpin ${group.displayName}` : `Pin ${group.displayName}`
                  }
                  aria-pressed={group.pinned}
                  onClick={() => setProjectGroupPinned(group, !group.pinned)}
                />
              }
            >
              <PinIcon className={group.pinned ? "fill-current" : undefined} />
            </TooltipTrigger>
            <TooltipPopup>{group.pinned ? "Unpin project" : "Pin project"}</TooltipPopup>
          </Tooltip>
        ) : null}
        <Menu>
          <Tooltip>
            <TooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <Button
                      id={moreId}
                      size="icon"
                      variant="ghost-muted"
                      aria-label="More for this project"
                    />
                  }
                />
              }
            >
              <EllipsisIcon />
            </TooltipTrigger>
            <TooltipPopup>More</TooltipPopup>
          </Tooltip>
          <MenuPopup align="end">
            <MenuItem disabled={!canChange} onClick={() => setRenaming(true)}>
              Rename
            </MenuItem>
            {canReveal ? (
              <MenuItem onClick={() => void showInFinder()}>Show in Finder</MenuItem>
            ) : null}
            <MenuItem disabled={!canChange} onClick={() => void archive()}>
              Archive
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {describing ? (
        <InlineEdit
          label="Description"
          initial={description}
          maxLength={VIDEO_PROJECT_DESCRIPTION_MAX}
          limitMessage={`A description can be up to ${VIDEO_PROJECT_DESCRIPTION_MAX} characters.`}
          onDone={(value, refocus) => void describe(value, refocus)}
          onCancel={() => stopDescribing(true)}
        />
      ) : (
        // A description is at most 200 characters, so it wraps whole rather than being cut.
        <p className="flex min-w-0 items-start gap-1.5 text-muted-foreground text-sm">
          {canChange ? (
            <button
              id={descriptionId}
              type="button"
              className="-mx-1 min-h-7 min-w-0 break-words rounded-sm px-1 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              aria-label={description ? `Edit description: ${description}` : "Add a description"}
              onClick={() => setDescribing(true)}
            >
              {description || "Add a one-line description"}
            </button>
          ) : (
            <span className="min-w-0 break-words">{description}</span>
          )}
          {summary !== null && summary.durationMs > 0 ? (
            <span className="shrink-0 leading-7">· {formatLength(summary.durationMs)}</span>
          ) : null}
        </p>
      )}
    </header>
  );
}

/** A one-line field: Enter or leaving it saves, Escape puts it back. */
function InlineEdit(props: {
  readonly label: string;
  readonly initial: string;
  readonly maxLength?: number;
  /** Said under the field once the text reaches `maxLength`. */
  readonly limitMessage?: string;
  readonly size?: "lg";
  /** `refocus`: the field closed without focus moving to another control (Enter, or a click away). */
  readonly onDone: (value: string, refocus: boolean) => void;
  readonly onCancel: () => void;
}) {
  const [value, setValue] = useState(props.initial);
  const cancelled = useRef(false);
  const limitId = useId();
  const atLimit =
    props.maxLength !== undefined &&
    props.limitMessage !== undefined &&
    value.length >= props.maxLength;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <Input
        aria-label={props.label}
        autoFocus
        value={value}
        maxLength={props.maxLength}
        {...(props.size === undefined ? {} : { size: props.size })}
        onValueChange={setValue}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancelled.current = true;
            props.onCancel();
          }
        }}
        onBlur={(event) => {
          if (!cancelled.current) props.onDone(value, event.relatedTarget === null);
        }}
        aria-describedby={atLimit ? limitId : undefined}
      />
      {atLimit ? (
        <p id={limitId} role="status" className="text-muted-foreground text-xs">
          {props.limitMessage}
        </p>
      ) : null}
    </div>
  );
}

function NewChatBox(props: {
  readonly projectRef: ScopedProjectRef;
  readonly name: string;
  readonly id: string;
  readonly text: string;
  readonly onText: (text: string) => void;
}) {
  const { id, text, onText: setText } = props;
  const startChat = useStartProjectChat();
  const importFootage = useImportFootage(props.projectRef.environmentId);
  const [files, setFiles] = useState<ReadonlyArray<string>>([]);
  const [sending, setSending] = useState(false);
  const canAttach = footagePicking.available();
  const canSend = (text.trim().length > 0 || files.length > 0) && !sending;
  const send = async () => {
    if (!canSend) return;
    setSending(true);
    const opened = await startChat(props.projectRef, text).finally(() => setSending(false));
    if (opened._tag === "failed") {
      toastManager.add({
        type: "error",
        title: "Couldn't start the chat",
        description: opened.message,
      });
      return;
    }
    setText("");
    const attached = files;
    setFiles([]);
    await importFootage(props.projectRef.projectId, attached);
  };
  return (
    <form
      aria-label={`New chat in ${props.name}`}
      className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs/5 has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-inset has-[textarea:focus-visible]:ring-ring [&_textarea]:resize-none [&_textarea]:placeholder:text-muted-foreground"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={`${id}-prompt`} className="sr-only">
        Start a new chat in this project
      </label>
      <Textarea
        id={`${id}-prompt`}
        unstyled
        value={text}
        placeholder="Start a new chat in this project…"
        disabled={sending}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
      />
      {files.length > 0 ? (
        <ul aria-label="Files to add to Media" className="flex flex-wrap gap-1.5">
          {files.map((path) => {
            const name = mediaFileName(path);
            return (
              <li
                key={path}
                className="flex items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-xs"
              >
                <span className="max-w-48 truncate">{name}</span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Remove ${name}`}
                  onClick={() => setFiles((current) => current.filter((entry) => entry !== path))}
                >
                  <XIcon />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="flex items-center justify-between">
        {canAttach ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label="Add footage to Media"
                  disabled={sending}
                  onClick={async () => {
                    const picked = await footagePicking.pick();
                    setFiles((current) => [
                      ...current,
                      ...picked.filter((path) => !current.includes(path)),
                    ]);
                  }}
                />
              }
            >
              <PaperclipIcon />
            </TooltipTrigger>
            <TooltipPopup>Add footage to Media</TooltipPopup>
          </Tooltip>
        ) : (
          <span />
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="submit"
                size="icon-sm"
                aria-label="Start chat (Enter)"
                disabled={!canSend}
              />
            }
          >
            {sending ? <Spinner aria-hidden /> : <ArrowUpIcon />}
          </TooltipTrigger>
          <TooltipPopup>Start chat (Enter)</TooltipPopup>
        </Tooltip>
      </div>
    </form>
  );
}

const CHAT_EXAMPLES = ["Cut the pauses", "Add captions"] as const;

function ProjectChats(props: {
  readonly group: SidebarProjectSnapshot;
  readonly projectRef: ScopedProjectRef;
  readonly onExample: (example: string) => void;
}) {
  const chats = useProjectChats(props.group.memberProjects);
  const versions = useProjectVersions(props.projectRef);
  const versionList = versions._tag === "ready" ? versions.versions : [];
  const headingId = useId();
  const [current, setCurrent] = useState(0);
  const moveBetweenChats = (event: KeyboardEvent<HTMLUListElement>) => {
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-project-chat]")];
    const at = rows.indexOf(event.target as HTMLElement);
    if (at === -1) return;
    const next =
      event.key === "ArrowDown"
        ? Math.min(at + 1, rows.length - 1)
        : event.key === "ArrowUp"
          ? Math.max(at - 1, 0)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? rows.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    rows[next]?.focus();
  };
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h2
        id={headingId}
        className="font-medium text-muted-foreground text-xs uppercase tracking-wide"
      >
        Chats in this project
      </h2>
      {chats.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 py-3 text-muted-foreground text-sm">
          <span>No chats yet. Type above to start one, or try:</span>
          {CHAT_EXAMPLES.map((example) => (
            <Button
              key={example}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => props.onExample(example)}
            >
              {example}
            </Button>
          ))}
        </div>
      ) : (
        // One Tab stop for the list; the arrow keys, Home and End move between chats.
        <ul className="flex flex-col divide-y border-t" onKeyDown={moveBetweenChats}>
          {chats.map((chat, index) => (
            <ChatRow
              key={chat.id}
              chat={chat}
              versions={versionList}
              tabbable={index === Math.min(current, chats.length - 1)}
              onFocused={() => setCurrent(index)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ChatRow(props: {
  readonly chat: EnvironmentThreadShell;
  readonly versions: ReadonlyArray<EditVersion>;
  readonly tabbable: boolean;
  readonly onFocused: () => void;
}) {
  const { chat } = props;
  const summary = chatSummaryLine({
    threadId: chat.id,
    versions: props.versions,
  });
  const at = new Date(getThreadSortTimestamp(chat, "updated_at")).toISOString();
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={{ environmentId: chat.environmentId, threadId: chat.id }}
        className="flex items-start gap-3 rounded-md px-2 py-2.5 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        data-project-chat={chat.id}
        tabIndex={props.tabbable ? 0 : -1}
        onFocus={props.onFocused}
      >
        <MessageSquareIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm">{chat.title}</span>
          {summary === null ? null : (
            <span className="truncate text-muted-foreground text-xs">{summary}</span>
          )}
        </span>
        <span className="shrink-0 text-muted-foreground text-xs">
          {formatRelativeTimeLabel(at)}
        </span>
      </Link>
    </li>
  );
}

function LatestCut(props: {
  readonly group: SidebarProjectSnapshot;
  readonly projectRef: ScopedProjectRef;
  readonly summary: VideoProjectSummary;
}) {
  const { summary } = props;
  const openEditor = useOpenProjectEditor();
  const [opening, setOpening] = useState(false);
  return (
    <section aria-label="Latest cut" className="overflow-hidden rounded-xl border bg-card">
      <ProjectPoster
        project={props.group}
        projectRef={props.projectRef}
        hasPicture={summary.hasPicture}
      />
      <div className="flex items-center gap-3 p-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-1.5 font-medium text-sm">
            <span>
              {summary.currentVersion === undefined
                ? "Nothing cut yet"
                : `Latest cut: v${summary.currentVersion}`}
            </span>
            {summary.currentVersion === undefined ? null : (
              <Badge variant="warning" size="sm">
                Main
              </Badge>
            )}
          </span>
          {summary.versionCount === 0 && summary.openComments === 0 ? null : (
            <span className="truncate text-muted-foreground text-xs">
              {[
                summary.versionCount === 0 ? null : plural(summary.versionCount, "version"),
                summary.openComments === 0
                  ? null
                  : `${plural(summary.openComments, "comment")} waiting`,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
            </span>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={opening}
          onClick={async () => {
            setOpening(true);
            await openEditor(props.projectRef);
            setOpening(false);
          }}
        >
          Open editor
        </Button>
      </div>
    </section>
  );
}

function mediaLength(item: MediaAsset, fallbackFps: { num: number; den: number }): string | null {
  if (item.durationFrames === undefined) return null;
  const fps = item.fps ?? fallbackFps;
  return formatMediaLength(item.durationFrames, fps);
}

function ProjectMedia(props: { readonly projectRef: ScopedProjectRef }) {
  const media = useMediaLibrary(props.projectRef);
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-xl border bg-card p-3"
    >
      <div className="flex items-baseline justify-between">
        <h2 id={headingId} className="font-medium text-sm">
          Media
        </h2>
        {media._tag === "ready" && media.snapshot.items.length > 0 ? (
          <span className="text-muted-foreground text-xs">
            {plural(media.snapshot.items.length, "file")}
          </span>
        ) : null}
      </div>
      {media._tag === "loading" ? (
        <Skeleton className="h-8 w-full" />
      ) : media._tag === "unavailable" ? (
        <p className="text-muted-foreground text-xs">Couldn't read this project's media.</p>
      ) : media.snapshot.items.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          No media yet. Drop footage into a chat to add it.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {media.snapshot.items.slice(0, MEDIA_SHOWN).map((item) => (
            <li key={item.id} className="flex items-center gap-2.5 text-sm">
              <span className="flex h-6 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-muted text-muted-foreground [&_svg]:size-3.5">
                <MediaThumbnail projectRef={props.projectRef} item={item} />
              </span>
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {mediaLength(item, media.snapshot.fps)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MediaThumbnail(props: {
  readonly projectRef: ScopedProjectRef;
  readonly item: MediaAsset;
}) {
  const { projectRef, item } = props;
  const url = useAssetUrlState(
    item.hasThumbnail ? projectRef.environmentId : null,
    item.hasThumbnail
      ? {
          _tag: "project-media",
          projectId: projectRef.projectId,
          mediaId: item.id,
          variant: "thumbnail",
        }
      : null,
  );
  if (url._tag === "Success") {
    return <img src={url.url} alt="" className="size-full object-cover" draggable={false} />;
  }
  return item.hasVideo ? <FilmIcon aria-hidden /> : <AudioLinesIcon aria-hidden />;
}

function ProjectLibrary(props: {
  readonly projectRef: ScopedProjectRef;
  readonly libraryId: LibraryId | null;
}) {
  const { projectRef } = props;
  const libraries = useLibraries(projectRef.environmentId);
  const library = useLibrary(projectRef.environmentId, props.libraryId);
  const link = useAtomCommand(videoProjectEnvironment.linkLibrary, { reportFailure: false });
  const createLibrary = useAtomCommand(videoProjectEnvironment.createLibrary, {
    reportFailure: false,
  });
  const canChange = readEnvironmentScope(projectRef.environmentId, AuthOrchestrationOperateScope);
  const [changing, setChanging] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const libraryList = libraries._tag === "ready" ? libraries.value : [];
  const summary = libraryList.find((candidate) => candidate.id === props.libraryId);
  const current: LibraryChoice =
    props.libraryId === null ? { _tag: "none" } : { _tag: "library", id: props.libraryId };

  const linkTo = async (libraryId: LibraryId | null) => {
    setBusy(true);
    const result = await link({
      environmentId: projectRef.environmentId,
      input: { projectId: projectRef.projectId, libraryId },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: "Couldn't change the library",
        description: explanationOf(result),
      });
      return;
    }
    setChanging(false);
    setNewName(null);
    setChanged(true);
    refreshVideoProjects(projectRef.environmentId);
  };
  const choose = (choice: LibraryChoice) => {
    if (choice._tag === "new") {
      setNewName("");
      return;
    }
    setNewName(null);
    void linkTo(choice._tag === "library" ? choice.id : null);
  };
  const createAndLink = async () => {
    const name = newName?.trim() ?? "";
    if (name.length === 0) return;
    setBusy(true);
    const made = await createLibrary({ environmentId: projectRef.environmentId, input: { name } });
    if (made._tag === "Failure") {
      setBusy(false);
      toastManager.add({
        type: "error",
        title: "Couldn't make the library",
        description: explanationOf(made),
      });
      return;
    }
    await linkTo(made.value.id);
  };

  const colours = library?.brand.colours ?? [];
  return (
    <section aria-label="Library" className="flex flex-col gap-2 rounded-xl border bg-card p-3">
      {props.libraryId === null ? (
        <div className="flex items-center gap-2 text-sm">
          <LibraryIcon aria-hidden className="size-4 text-muted-foreground" />
          <span className="text-muted-foreground">No library</span>
          {canChange && !changing ? (
            <>
              <span className="text-muted-foreground">·</span>
              <Button size="sm" variant="link" onClick={() => setChanging(true)}>
                Link one
              </Button>
            </>
          ) : null}
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <LibraryIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate font-medium text-sm">
              Library: {summary?.name ?? library?.name ?? "…"}
            </span>
            {canChange && !changing ? (
              <Button
                size="sm"
                variant="link"
                className="self-start"
                aria-label="Change library"
                onClick={() => setChanging(true)}
              >
                Change
              </Button>
            ) : null}
          </div>
          {colours.length > 0 ? (
            <span role="img" aria-label="Brand colours" className="flex shrink-0 gap-0.5">
              {colours.slice(0, 4).map((colour) => (
                <LibrarySwatch key={colour} library={{ colour }} />
              ))}
            </span>
          ) : null}
        </div>
      )}
      {changing ? (
        <div className="flex flex-col gap-2">
          <LibraryPicker
            libraries={libraryList}
            value={newName === null ? current : { _tag: "new" }}
            disabled={busy}
            onChange={choose}
          />
          {newName !== null ? (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void createAndLink();
              }}
            >
              <Input
                aria-label="New library name"
                autoFocus
                value={newName}
                placeholder="Library name"
                disabled={busy}
                onValueChange={setNewName}
              />
              <Button type="submit" size="sm" disabled={busy || newName.trim().length === 0}>
                Create
              </Button>
            </form>
          ) : null}
          <Button
            size="sm"
            variant="ghost-muted"
            className="self-start"
            disabled={busy}
            onClick={() => {
              setChanging(false);
              setNewName(null);
            }}
          >
            Cancel
          </Button>
        </div>
      ) : null}
      {changed ? (
        <p role="status" className="text-muted-foreground text-xs">
          The change applies to new chats in this project.
        </p>
      ) : null}
    </section>
  );
}
