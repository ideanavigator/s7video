// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor panel's Versions tab (S7V-069): every version of the project's edit, newest first,
 * shared by all its chats. The newest is Main (S7V-076). Another row can be previewed (read only),
 * named, made main again (which adds a new version, so nothing is lost) or deleted.
 */
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EDIT_VERSION_TAG_MAX,
  type EditDocument,
  type EditVersion,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import {
  EyeIcon,
  HistoryIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  TagIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import {
  editEnvironment,
  type ProjectVersionsState,
  refreshProjectVersions,
  useProjectEdit,
  useProjectVersions,
} from "../../editor/editStore";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { IconAction } from "./IconAction";
import { TabMessage } from "./TabMessage";

const authorWords = { assistant: "Assistant", you: "You", outside: "Outside the app" } as const;
const spokenAuthor = {
  assistant: "by the assistant",
  you: "by you",
  outside: "changed outside the app",
} as const;

const timeFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const whenOf = (version: EditVersion) => timeFormat.format(version.at);

interface VersionsListProps {
  readonly state: ProjectVersionsState;
  /** The version playing in the player, if one is previewed. */
  readonly previewing: number | null;
  readonly onPreview: (version: EditVersion) => void;
  readonly onTag: (version: EditVersion) => void;
  readonly onRestore: (version: EditVersion) => void;
  readonly onDelete: (version: EditVersion) => void;
  /** A link to the chat that made it; the container renders a router link. */
  readonly renderChatLink: (version: EditVersion, tabIndex: number) => ReactNode;
}

function VersionRow(
  props: VersionsListProps & {
    readonly version: EditVersion;
    /** The list's one Tab stop: this row and its actions take Tab; the others wait for arrows. */
    readonly active: boolean;
    readonly onActivate: () => void;
  },
) {
  const { version } = props;
  const tabIndex = props.active ? 0 : -1;
  const previewing = props.previewing === version.n;
  const when = whenOf(version);
  const summary = version.changes.join("; ");
  // The whole summary shows only when its line is cut: on hover, or while focus is in the row.
  const summaryElement = useRef<HTMLDivElement | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const summaryCut = () => {
    const element = summaryElement.current;
    return element !== null && element.scrollWidth > element.clientWidth;
  };
  const onRowBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setSummaryOpen(false);
  };
  return (
    <div
      role="listitem"
      tabIndex={tabIndex}
      data-version-row=""
      aria-label={[
        `Version ${version.n}`,
        version.tag,
        spokenAuthor[version.author],
        when,
        version.current ? "main" : undefined,
        previewing ? "previewing" : undefined,
      ]
        .filter(Boolean)
        .join(", ")}
      data-current={version.current}
      data-version={version.n}
      // Chosen (Main) is a fill; focus is a 2 px ring inside the row, never the same mark (S7V-104).
      className="group/version flex flex-col gap-1 rounded-md px-2 py-1 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[current=true]:bg-accent"
      onFocus={(event) => {
        props.onActivate();
        setSummaryOpen(event.target.matches(":focus-visible") && summaryCut());
      }}
      onBlur={onRowBlur}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-sm">
        <span className="shrink-0 font-medium tabular-nums">v{version.n}</span>
        {version.tag !== undefined && (
          <span className="min-w-0 truncate font-medium">{version.tag}</span>
        )}
        {version.current && (
          <Badge variant="info" size="sm">
            Main
          </Badge>
        )}
        {previewing && (
          <Badge variant="outline" size="sm">
            Previewing
          </Badge>
        )}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {authorWords[version.author]} · {when}
        </span>
      </div>
      {/*
        Actions share the summary's one line, so every row fits the tab room's whole 62 px rows
        (S7V-076, S7V-122); a long summary is cut, and shows whole on hover or keyboard focus.
      */}
      <div className="flex items-center gap-2">
        <Tooltip open={summaryOpen} onOpenChange={(open) => setSummaryOpen(open && summaryCut())}>
          <TooltipTrigger
            render={
              <div
                ref={summaryElement}
                className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                data-testid="version-summary"
              >
                {summary}
              </div>
            }
          />
          <TooltipPopup side="top" className="max-w-80">
            {summary}
          </TooltipPopup>
        </Tooltip>
        {/* Shown on hover or focus in the row, keeping their room so the row doesn't shift. */}
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within/version:opacity-100 group-hover/version:opacity-100">
          {!version.current && (
            <IconAction
              label={`Preview v${version.n}`}
              tooltip={previewing ? "Playing this version now" : "Preview this version"}
              tabIndex={tabIndex}
              disabled={previewing}
              onClick={() => props.onPreview(version)}
              tooltipSide="top"
              explainDisabled
            >
              <EyeIcon />
            </IconAction>
          )}
          {!version.current && (
            <IconAction
              label={`Make v${version.n} the main version`}
              tooltip="Make this the main version"
              tabIndex={tabIndex}
              onClick={() => props.onRestore(version)}
              tooltipSide="top"
            >
              <RotateCcwIcon />
            </IconAction>
          )}
          <IconAction
            label={version.tag === undefined ? `Name v${version.n}` : `Rename v${version.n}`}
            tooltip={version.tag === undefined ? "Name this version" : "Rename this version"}
            tabIndex={tabIndex}
            onClick={() => props.onTag(version)}
            tooltipSide="top"
          >
            <TagIcon />
          </IconAction>
          <IconAction
            label={`Delete v${version.n}`}
            tooltip={
              version.current
                ? "The main version can't be deleted. Make another version main first."
                : "Delete this version"
            }
            tabIndex={tabIndex}
            disabled={version.current}
            onClick={() => props.onDelete(version)}
            tooltipSide="top"
            explainDisabled
          >
            <Trash2Icon />
          </IconAction>
          {props.renderChatLink(version, tabIndex)}
        </div>
      </div>
    </div>
  );
}

function VersionsList(props: VersionsListProps) {
  if (props.state._tag === "loading") {
    return (
      <div className="flex h-full items-center justify-center" role="status">
        <Spinner aria-label="Loading versions" />
      </div>
    );
  }
  if (props.state._tag === "unavailable") {
    return (
      <TabMessage
        icon={<TriangleAlertIcon />}
        title="Versions aren't available."
        description={props.state.message}
      />
    );
  }
  if (props.state.versions.length === 0) {
    return (
      <TabMessage
        icon={<HistoryIcon />}
        title="No versions yet."
        description="Each change you or the assistant makes is saved here."
      />
    );
  }
  return <VersionRows {...props} versions={props.state.versions} />;
}

/** Up and Down move between rows, Home and End to the ends, Enter previews (S7V-104). */
function VersionRows(props: VersionsListProps & { readonly versions: ReadonlyArray<EditVersion> }) {
  const [activeN, setActiveN] = useState<number | null>(null);
  const active = props.versions.some((version) => version.n === activeN)
    ? activeN
    : props.versions[0]!.n;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-version-row]");
    if (row === null) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-version-row]")];
    const index = rows.indexOf(row);
    const next =
      event.key === "ArrowDown"
        ? rows[index + 1]
        : event.key === "ArrowUp"
          ? rows[index - 1]
          : event.key === "Home"
            ? rows[0]
            : event.key === "End"
              ? rows.at(-1)
              : undefined;
    if (next !== undefined) {
      event.preventDefault();
      next.focus();
      next.scrollIntoView({ block: "nearest" });
      return;
    }
    if (event.key === "Enter" && event.target === row) {
      const version = props.versions[index];
      if (version !== undefined && !version.current && props.previewing !== version.n) {
        event.preventDefault();
        props.onPreview(version);
      }
    }
  };
  return (
    <div
      role="list"
      aria-label="Versions"
      className="flex h-full flex-col gap-0.5 overflow-y-auto p-0.5"
      onKeyDown={onKeyDown}
    >
      {props.versions.map((version) => (
        <VersionRow
          key={version.n}
          {...props}
          version={version}
          active={version.n === active}
          onActivate={() => setActiveN(version.n)}
        />
      ))}
    </div>
  );
}

/** Names a version; an empty name clears it. */
function TagDialog(props: {
  readonly version: EditVersion | null;
  readonly error: string | null;
  readonly onSave: (tag: string | null) => void;
  readonly onCancel: () => void;
}) {
  return (
    <Dialog open={props.version !== null} onOpenChange={(open) => !open && props.onCancel()}>
      {props.version !== null && (
        <TagForm
          key={props.version.n}
          version={props.version}
          error={props.error}
          onSave={props.onSave}
          onCancel={props.onCancel}
        />
      )}
    </Dialog>
  );
}

function TagForm(props: {
  readonly version: EditVersion;
  readonly error: string | null;
  readonly onSave: (tag: string | null) => void;
  readonly onCancel: () => void;
}) {
  const [value, setValue] = useState(props.version.tag ?? "");
  const inputId = useId();
  const errorId = useId();
  const trimmed = value.trim();
  return (
    <DialogPopup>
      {/* The form takes the popup's column layout, so Save and Cancel sit inside it (S7V-101). */}
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSave(trimmed === "" ? null : trimmed);
        }}
      >
        <DialogHeader>
          <DialogTitle>Name v{props.version.n}</DialogTitle>
          <DialogDescription>
            A short name, such as "tight cut". Each name is used once in this project. Leave it
            empty to remove the name.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label htmlFor={inputId} className="sr-only">
            Version name
          </label>
          <Input
            id={inputId}
            value={value}
            maxLength={EDIT_VERSION_TAG_MAX}
            autoFocus
            // A rename replaces the old name as you type (S7V-101).
            onFocus={(event) => event.currentTarget.select()}
            aria-invalid={props.error !== null}
            aria-describedby={props.error === null ? undefined : errorId}
            onChange={(event) => setValue(event.target.value)}
          />
          {props.error !== null && (
            <p id={errorId} role="alert" className="mt-2 text-sm text-destructive-foreground">
              {props.error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button type="button" variant="outline" size="sm" onClick={props.onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm">
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message !== "" ? error.message : fallback;

export function VersionsTab(props: {
  readonly projectRef: ScopedProjectRef;
  readonly previewing: number | null;
  /** Plays a version in the player, read only. */
  readonly onPreview: (n: number, document: EditDocument) => void;
  /** Back to the current edit, after a restore. */
  readonly onShowCurrent: () => void;
}) {
  const { projectRef } = props;
  const { environmentId, projectId } = projectRef;
  const state = useProjectVersions(projectRef);
  const edit = useProjectEdit(projectRef);
  const getVersion = useAtomCommand(editEnvironment.versionGet, { reportFailure: false });
  const tagVersion = useAtomCommand(editEnvironment.versionTag, { reportFailure: false });
  const restoreVersion = useAtomCommand(editEnvironment.versionRestore, { reportFailure: false });
  const deleteVersion = useAtomCommand(editEnvironment.versionDelete, { reportFailure: false });
  const [tagging, setTagging] = useState<EditVersion | null>(null);
  const [tagError, setTagError] = useState<string | null>(null);

  const preview = async (version: EditVersion) => {
    const result = await getVersion({ environmentId, input: { projectId, n: version.n } });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: `Couldn't preview v${version.n}`,
        description: messageOf(squashAtomCommandFailure(result), "Try again."),
      });
      return;
    }
    props.onPreview(version.n, result.value.document);
  };

  const saveTag = async (tag: string | null) => {
    if (tagging === null) return;
    const result = await tagVersion({ environmentId, input: { projectId, n: tagging.n, tag } });
    if (result._tag === "Failure") {
      setTagError(messageOf(squashAtomCommandFailure(result), "The name couldn't be saved."));
      return;
    }
    const { n } = tagging;
    setTagging(null);
    setTagError(null);
    refreshProjectVersions(projectRef);
    // The named row stays in view, even in a short tab (S7V-101).
    window.requestAnimationFrame(() =>
      document
        .querySelector(`[role=list][aria-label=Versions] [data-version="${n}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  };

  const restore = async (version: EditVersion) => {
    if (edit._tag !== "ready") return;
    const result = await restoreVersion({
      environmentId,
      input: { projectId, n: version.n, baseRevision: edit.snapshot.revision },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: `Couldn't make v${version.n} main`,
        description: messageOf(squashAtomCommandFailure(result), "Try again."),
      });
      return;
    }
    props.onShowCurrent();
    // The server makes no version when the edit already matches (S7V-104 UX review).
    if (result.value.revision === edit.snapshot.revision) {
      toastManager.add({
        type: "info",
        title: `v${version.n} is already the same as the main version`,
        description: "Nothing changed.",
      });
      return;
    }
    // The new Main version is the newest, at the top of the list (S7V-104).
    window.requestAnimationFrame(() =>
      document.querySelector("[role=list][aria-label=Versions]")?.scrollTo({ top: 0 }),
    );
  };

  const remove = async (version: EditVersion) => {
    const confirmed =
      (await requestConfirmDialog(
        `Delete v${version.n}${version.tag === undefined ? "" : ` "${version.tag}"`}? Your clips in Media are not touched.`,
        { variant: "destructive" },
      )) ?? false;
    if (!confirmed) return;
    const result = await deleteVersion({ environmentId, input: { projectId, n: version.n } });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: `Couldn't delete v${version.n}`,
        description: messageOf(squashAtomCommandFailure(result), "Try again."),
      });
      return;
    }
    if (props.previewing === version.n) props.onShowCurrent();
    refreshProjectVersions(projectRef);
  };

  return (
    <>
      <VersionsList
        state={state}
        previewing={props.previewing}
        onPreview={(version) => void preview(version)}
        onTag={(version) => {
          setTagError(null);
          setTagging(version);
        }}
        onRestore={(version) => void restore(version)}
        onDelete={(version) => void remove(version)}
        renderChatLink={(version, tabIndex) =>
          version.threadId === undefined ? null : (
            <IconAction
              label={`Open the chat that made v${version.n}`}
              tooltip="Open the chat that made this version"
              tabIndex={tabIndex}
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams({ environmentId, threadId: version.threadId })}
                />
              }
              tooltipSide="top"
            >
              <MessageSquareIcon />
            </IconAction>
          )
        }
      />
      <TagDialog
        version={tagging}
        error={tagError}
        onSave={(tag) => void saveTag(tag)}
        onCancel={() => {
          setTagging(null);
          setTagError(null);
        }}
      />
    </>
  );
}
