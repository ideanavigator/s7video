// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** S7V-083: comment mode, the ruler's pins and the Comments tab in the Editor, with RPC mocks. */
import { scopedProjectKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  CommentAnnotation,
  type CommentId,
  CommentsError,
  type CommentShape,
  type ConfirmDialogOptions,
  type CommentState,
  type CommentView,
  EnvironmentId,
  type MediaAsset,
  ProjectId,
  type ScopedThreadRef,
  ThreadId,
  type TranscribeModelsStatus,
  commentStillPath,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import type { ProjectCommentsState } from "../../editor/commentStore";
import {
  type ProjectEditState,
  type ProjectVersionsState,
  rememberPlayerFrame,
  requestPlayerSeek,
  subscribePlayerSeek,
  useEditPlayerStore,
  useSpeechModelRequests,
} from "../../editor/editStore";
import type { MediaLibraryState } from "../../state/media";

const state = vi.hoisted(() => ({
  edit: { _tag: "loading" } as ProjectEditState,
  library: { _tag: "loading" } as MediaLibraryState,
  comments: { _tag: "loading" } as ProjectCommentsState,
  versions: { _tag: "loading" } as ProjectVersionsState,
  speech: null as TranscribeModelsStatus | null,
  /** The chat's thread as the Editor reads it (S7V-084): its runs and messages. */
  thread: null as unknown,
}));
/** Holds the next burn-in until the test lets it go; `last` settles when that burn has. */
const burn = vi.hoisted(() => ({
  hold: null as Promise<void> | null,
  last: Promise.resolve() as Promise<unknown>,
}));
const commands = vi.hoisted(() => ({
  frameStill: vi.fn(),
  create: vi.fn(),
  still: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  reopen: vi.fn(),
  dismiss: vi.fn(),
  apply: vi.fn(async () => ({ _tag: "Success", value: { revision: 8 } })),
}));
const toasts = vi.hoisted(() => ({ add: vi.fn() }));
const confirm = vi.hoisted(() => ({
  request: vi.fn(async (_message: string, _options?: ConfirmDialogOptions) => true),
}));

vi.mock(import("../ui/toast"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, toastManager: { ...actual.toastManager, add: toasts.add } };
});
vi.mock(import("../../confirmDialog"), async (importOriginal) => ({
  ...(await importOriginal()),
  requestConfirmDialog: confirm.request,
}));
vi.mock(import("../../editor/editStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useProjectEdit: () => state.edit,
  useProjectExport: () => ({ job: null, status: null }),
  useMediaTranscript: () => ({ _tag: "loading" }) as never,
  useTranscriptionJobs: () => ({ transcribe: null, download: null }),
  useProjectVersions: () => state.versions,
  useCaptionStills: () => ({ _tag: "none" }) as never,
  useSpeechModelStatus: () => state.speech,
}));
vi.mock(import("../../editor/commentMarks"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    burnMarks: (input: Parameters<typeof actual.burnMarks>[0]) => {
      const { hold } = burn;
      burn.hold = null;
      const burned =
        hold === null ? actual.burnMarks(input) : hold.then(() => actual.burnMarks(input));
      burn.last = burned;
      return burned;
    },
  };
});
vi.mock(import("../../editor/commentStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useProjectComments: () => state.comments,
}));
vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useQuietThreadProjection: () => state.thread as never,
}));
vi.mock(import("../../editor/exportFiles"), async (importOriginal) => ({
  ...(await importOriginal()),
  useWorkspaceRoot: () => "/Users/me/Movies/Charger reel",
  useCanRevealFiles: () => true,
  useExportFileSize: () => null,
  useExportFileCheck: () => async () => "present" as const,
}));
vi.mock(import("../../state/media"), async (importOriginal) => ({
  ...(await importOriginal()),
  useMediaLibrary: () => state.library,
  mediaEnvironment: { plan: { label: "environment-data:media:import-plan" } } as never,
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: { label: string } | undefined) => {
    const label = command?.label ?? "";
    return label.endsWith("edit:frame-still")
      ? commands.frameStill
      : label.endsWith("comments:create")
        ? commands.create
        : label.endsWith("comments:still")
          ? commands.still
          : label.endsWith("comments:update")
            ? commands.update
            : label.endsWith("comments:remove")
              ? commands.remove
              : label.endsWith("comments:reopen")
                ? commands.reopen
                : label.endsWith("comments:dismiss")
                  ? commands.dismiss
                  : label.endsWith("edit:apply")
                    ? commands.apply
                    : // A split or an undo from the timeline's keys: applied, nothing to show.
                      vi.fn(async () => ({ _tag: "Success", value: { revision: 8 } }));
  }) as never,
}));
vi.mock(import("../../assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrlState: (() => ({ _tag: "Success", url: "" })) as never,
  useAssetUrlMinter: (() => async () => null) as never,
}));

import "../../index.css";

import { useComposerDraftStore } from "../../composerDraftStore";
import { commentIdsInChat, videoCommentRecord } from "../../editor/commentChips";
import { useCommentCommand } from "../../editor/commentCommand";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { shouldTypeToFocusComposer } from "../chat/composerFocusRedirect";
import { EDITOR_KEYS_FOCUS_EVENT } from "../../lib/editorKeys";
import { NOTE_PLACEHOLDER } from "./CommentBar";
import { STILL_FAILED_TEXT, STILL_LOADING_TEXT } from "./CommentLayer";
import { NO_CLIP_TEXT, NO_CLIP_TITLE, SAVED_WITHOUT_PICTURE } from "./commentMode";
import { COMMENTS_DAMAGED_TEXT, COMMENTS_EMPTY_TEXT } from "./CommentsTab";
import EditorPanel, { COMMENT_OFF_TEXT } from "./EditorPanel";
import { VideoCommentChip } from "./VideoCommentChip";
import { applyThemePalette, brandThemeTokenVariables } from "../../themePalette";
import { BROWSER_ADD_MEDIA_HINT } from "./addMediaHint";
import { ComposerContextActionsContext } from "../composerContextPresentation";
import { SPEECH_MODEL_FOLDED } from "./SpeechModelPrompt";

const SPEECH_MODEL_PROMPT = /^Captions and cutting pauses need the speech model/u;

const BOX = "Draw a box";
const ARROW = "Draw an arrow";
const PEN = "Draw freehand";

const SHOTS = "../../../../../test-results/S7V-083";
const FPS = { num: 30, den: 1 };
const environmentId = EnvironmentId.make("env-1");
const projectId = ProjectId.make("project-1");
const projectKey = scopedProjectKey({ environmentId, projectId });
const isAnnotation = Schema.is(CommentAnnotation);

const asset = (id: string): MediaAsset => ({
  id,
  kind: "video",
  label: `${id}.mov`,
  storage: "reference",
  location: `/Users/me/Movies/${id}.mov`,
  state: "ready",
  sizeBytes: 1_000,
  durationFrames: 900,
  fps: FPS,
  hasVideo: true,
  hasAudio: true,
  hasThumbnail: false,
  proxy: { status: "none" },
});

type Canvas = { readonly width: number; readonly height: number };
const PORTRAIT: Canvas = { width: 1080, height: 1920 };
const LANDSCAPE: Canvas = { width: 1920, height: 1080 };

/** An edit of two clips with a gap (30 s in all), so the player is the clock-driven one. */
const setEdit = (canvas: Canvas = PORTRAIT, revision = 7) => {
  state.library = {
    _tag: "ready",
    snapshot: { projectId, fps: FPS, items: [asset("clip-0"), asset("clip-1")], importing: [] },
  };
  state.edit = {
    _tag: "ready",
    snapshot: {
      revision,
      canUndo: false,
      canRedo: false,
      document: {
        version: 1,
        fps: FPS,
        canvas,
        media: [],
        tracks: [
          {
            kind: "video",
            id: "v1",
            items: [
              { id: "a", media: "clip-0", start: 0, duration: 450, in: 10 },
              { id: "b", media: "clip-1", start: 480, duration: 420, in: 0 },
            ],
          },
        ],
        markers: [],
        metadata: {},
      },
    },
  };
};

/** A picture of the frame: flat colour blocks, drawn here, so no footage is in the test. */
const syntheticStill = (canvas: Canvas) => {
  const scale = 960 / Math.max(canvas.width, canvas.height);
  const width = Math.round(canvas.width * scale);
  const height = Math.round(canvas.height * scale);
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const context = element.getContext("2d")!;
  context.fillStyle = "rgb(40, 60, 90)";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "rgb(200, 190, 170)";
  context.fillRect(width * 0.3, height * 0.25, width * 0.4, height * 0.45);
  context.fillStyle = "rgb(250, 250, 250)";
  context.fillRect(width * 0.15, height * 0.8, width * 0.7, height * 0.06);
  // Yellow, where a flat orange mark is hardest to see.
  context.fillStyle = "rgb(250, 210, 40)";
  context.fillRect(width * 0.05, height * 0.05, width * 0.3, height * 0.1);
  return {
    pngBase64: element.toDataURL("image/png").slice("data:image/png;base64,".length),
    width,
    height,
  };
};

/** Footage that is nearly all light: white, yellow and a warm skin tone. */
const lightStill = (canvas: Canvas) => {
  const scale = 960 / Math.max(canvas.width, canvas.height);
  const width = Math.round(canvas.width * scale);
  const height = Math.round(canvas.height * scale);
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const context = element.getContext("2d")!;
  context.fillStyle = "rgb(250, 250, 250)";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "rgb(250, 210, 40)";
  context.fillRect(0, height * 0.05, width, height * 0.2);
  context.fillStyle = "rgb(254, 154, 0)";
  context.fillRect(0, height * 0.75, width, height * 0.2);
  context.fillStyle = "rgb(230, 190, 160)";
  context.fillRect(width * 0.3, height * 0.3, width * 0.4, height * 0.4);
  return {
    pngBase64: element.toDataURL("image/png").slice("data:image/png;base64,".length),
    width,
    height,
  };
};

const success = <A,>(value: A) => ({ _tag: "Success" as const, value });
const refused = (reason: CommentsError["reason"], explanation: string) => ({
  _tag: "Failure" as const,
  cause: Cause.fail(new CommentsError({ projectId, reason, explanation })),
});

// Never reset: a comment's picture is cached by its id, and each test wants its own.
let made = 0;
const view = (
  overrides: {
    readonly note?: string;
    readonly frame?: number | "cut" | { readonly cutIn: number };
    readonly state?: CommentState;
    readonly annotation?: ReadonlyArray<CommentShape>;
    readonly picture?: boolean;
    /** Resolved by the assistant; `version` is the one its reply made, when it made one. */
    readonly fixed?: { readonly version?: number; readonly note: string };
    /** Sent, and the assistant could not do it: its reason (S7V-123). */
    readonly leftOpen?: string;
  } = {},
): CommentView => {
  made += 1;
  const id = `c${made}` as CommentId;
  const frame = typeof overrides.frame === "number" ? overrides.frame : 90;
  return {
    comment: {
      id,
      createdAt: 1_800_000_000_000 + made,
      author: "you",
      note: overrides.note ?? "cut this look-away",
      ...(overrides.annotation === undefined ? {} : { annotation: overrides.annotation }),
      anchor: {
        mediaId: "clip-0",
        itemId: "a",
        sourceFrame: frame + 10,
        fps: FPS,
        timelineFrame: frame,
        copiesAtCreation: [],
      },
      state: overrides.state ?? "open",
      ...(overrides.fixed === undefined
        ? {}
        : {
            resolution: { by: "assistant", at: 1_800_000_100_000, note: overrides.fixed.note },
          }),
      ...(overrides.leftOpen === undefined
        ? {}
        : { leftOpen: { at: 1_800_000_100_000, note: overrides.leftOpen } }),
      ...(overrides.picture === false ? {} : { stillPath: commentStillPath(id) }),
    },
    place:
      overrides.frame === "cut"
        ? { cut: true }
        : typeof overrides.frame === "object"
          ? { cut: true, cutInVersion: overrides.frame.cutIn }
          : { timelineFrame: frame, itemId: "a" },
    ...(overrides.fixed?.version === undefined ? {} : { fixedInVersion: overrides.fixed.version }),
  };
};

const setComments = (comments: ReadonlyArray<CommentView>, warning?: string) => {
  state.comments = {
    _tag: "ready",
    snapshot: {
      revision: 3,
      editRevision: 7,
      comments,
      ...(warning === undefined ? {} : { warning }),
    },
  };
};

const reset = (canvas?: Canvas) => {
  // The running app sets the brand tokens from its theme files; the marks' colour is one.
  document.documentElement.style.setProperty(
    "--comment-mark",
    brandThemeTokenVariables("light")["--comment-mark"]!,
  );
  rememberPlayerFrame(projectKey, 0);
  for (const command of Object.values(commands)) command.mockReset();
  toasts.add.mockReset();
  confirm.request.mockClear();
  setEdit(canvas);
  setComments([]);
  state.versions = { _tag: "loading" };
  state.speech = null;
  useSpeechModelRequests.getState().clear(EnvironmentId.make("env-1"));
  state.thread = null;
  useComposerDraftStore.setState({ draftsByThreadKey: {} });
  burn.hold = null;
  useEditPlayerStore.getState().setSource(projectKey, { kind: "edit" });
  commands.frameStill.mockImplementation(async () => success(syntheticStill(canvas ?? PORTRAIT)));
  commands.still.mockImplementation(async () =>
    success({ pngBase64: syntheticStill(canvas ?? PORTRAIT).pngBase64 }),
  );
  commands.create.mockImplementation(
    async ({ input }: { readonly input: { readonly stillPng?: string } }) =>
      success(view({ picture: input.stillPng !== undefined })),
  );
};

const threadA = scopeThreadRef(environmentId, ThreadId.make("thread-a"));
const threadB = scopeThreadRef(environmentId, ThreadId.make("thread-b"));
const maximized = (thread: ScopedThreadRef) =>
  selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, thread).maximized === true;

/**
 * The app at its window size, as `EditorPanel.browser.test.tsx` lays it out (S7V-076). With a
 * chat (`thread`), the panel takes the chat column's room while that chat's panel is maximized,
 * as the app does.
 */
function Stage(props: {
  readonly thread?: ScopedThreadRef | undefined;
  /** The right panel's width; 60% of the room beside the sidebar when not given. */
  readonly panelPx?: number | undefined;
  readonly children: ReactNode;
}) {
  const { thread } = props;
  const wide = useRightPanelStore(
    (store) =>
      thread !== undefined &&
      selectThreadRightPanelState(store.byThreadKey, thread).maximized === true,
  );
  return (
    <div className="flex h-screen w-screen bg-background text-foreground">
      <div className="w-[255px] shrink-0 border-r text-sm text-muted-foreground">
        Sidebar (stand-in)
      </div>
      <div className="flex min-w-0 flex-1">
        {wide ? null : (
          <div className="flex min-w-0 flex-1 items-center justify-center border-r text-sm text-muted-foreground">
            Chat column (stand-in)
          </div>
        )}
        <div
          className="flex h-full flex-col"
          style={{ width: wide ? "100%" : props.panelPx !== undefined ? props.panelPx : "60%" }}
        >
          <div className="flex h-[52px] shrink-0 items-center border-b px-3 text-sm text-muted-foreground">
            Panel tabs (stand-in)
          </div>
          <div className="min-h-0 flex-1">{props.children}</div>
        </div>
      </div>
    </div>
  );
}

/** A new panel element each time, so a rerender reads the mocked stores again. */
const stage = (thread?: ScopedThreadRef, panelPx?: number) => (
  <Stage thread={thread} panelPx={panelPx}>
    <EditorPanel environmentId={environmentId} projectId={projectId} threadRef={thread} />
  </Stage>
);

const layout = (thread?: ScopedThreadRef) => render(stage(thread), { router: false });

const commentButton = () => page.getByTestId("editor-comment");
const layer = () => document.querySelector<HTMLElement>("[data-testid=comment-layer]")!;
const note = () => page.getByRole("textbox", { name: "Comment", exact: true });
const marks = () =>
  [...layer().querySelectorAll("[data-mark]")].map((mark) => mark.getAttribute("data-mark"));
const picture = () => document.querySelector<HTMLElement>("[data-canvas]")!.getBoundingClientRect();
const player = () => document.querySelector<HTMLElement>("[role=group][aria-label^=Player]")!;
const commentRow = (entry: CommentView) =>
  document.querySelector<HTMLElement>(`[data-comment="${entry.comment.id}"]`)!;
const mainOf = (entry: CommentView) =>
  commentRow(entry).querySelector<HTMLElement>("[data-comment-main]");
const withState = (entry: CommentView, next: CommentState): CommentView => ({
  ...entry,
  comment: { ...entry.comment, state: next },
});
/** A request the test answers when it chooses. */
const deferred = <A,>() => {
  let resolve!: (value: A) => void;
  const promise = new Promise<A>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

/** Presses C with focus on the player, as after a pause. */
const pressC = async () => {
  await act(() => player().focus());
  await userEvent.keyboard("c");
};

/** Drags on the picture between two places given as shares of it. */
const dragOnPicture = async (from: readonly [number, number], to: readonly [number, number]) => {
  const box = layer().getBoundingClientRect();
  const at = ([x, y]: readonly [number, number]) => ({
    clientX: box.left + x * box.width,
    clientY: box.top + y * box.height,
  });
  const fire = (type: string, point: { clientX: number; clientY: number }) =>
    layer().dispatchEvent(
      new PointerEvent(type, {
        ...point,
        pointerId: 1,
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
  // One event at a time, as a hand makes them.
  await act(() => fire("pointerdown", at(from)));
  await act(() => fire("pointermove", at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + 0.05])));
  await act(() => fire("pointermove", at(to)));
  await act(() => fire("pointerup", at(to)));
};

/** The saved picture's pixel at a share of the frame. */
const pixelOf = async (pngBase64: string, x: number, y: number) => {
  const image = new Image();
  image.src = `data:image/png;base64,${pngBase64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const [r, g, b] = context.getImageData(
    Math.round(x * canvas.width),
    Math.round(y * canvas.height),
    1,
    1,
  ).data;
  return { r: r!, g: g!, b: b!, width: canvas.width, height: canvas.height };
};

/** How bright the saved picture is down a column, around a share `y` of the frame. */
const brightnessDown = async (pngBase64: string, x: number, y: number, reach: number) => {
  const image = new Image();
  image.src = `data:image/png;base64,${pngBase64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0);
  const top = Math.round(y * canvas.height) - reach;
  const { data } = context.getImageData(Math.round(x * canvas.width), top, 1, reach * 2 + 1);
  return Array.from({ length: reach * 2 + 1 }, (_, row) => {
    const at = row * 4;
    return Math.round((data[at]! + data[at + 1]! + data[at + 2]!) / 3);
  });
};

const theme = (name: "dark" | "light") => {
  document.documentElement.classList.toggle("dark", name === "dark");
  return { [Symbol.dispose]: () => document.documentElement.classList.remove("dark") };
};

describe("Editor comments", () => {
  it("C pauses on the frame, shows its picture with the three marks, and Esc leaves nothing", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout();
    await expect.element(commentButton()).toBeVisible();
    await act(() => requestPlayerSeek(projectKey, 372));
    await pressC();
    await expect.element(note()).toHaveFocus();
    expect(commands.frameStill).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { projectId, timelineFrame: 372 },
    });
    await expect.element(screen.getByTestId("comment-still")).toBeVisible();
    await expect.element(screen.getByText("Comment at 0:12")).toBeVisible();
    const tools = screen.getByRole("toolbar", { name: "Marks" });
    for (const name of [BOX, ARROW, PEN, "Undo last mark", "Clear marks"]) {
      await expect.element(tools.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect
      .element(tools.getByRole("button", { name: BOX }))
      .toHaveAttribute("aria-pressed", "true");
    // The player holds its frame: its own controls wait, and look it, and the tabs make room.
    const controls = screen
      .getByRole("button", { name: "Play", exact: true })
      .element()
      .closest("[inert]");
    expect(controls).not.toBeNull();
    expect(getComputedStyle(controls!).opacity).toBe("0.6");
    expect(screen.getByRole("tablist", { name: "Editor views" }).query()).toBeNull();
    await expect.element(screen.getByPlaceholder(NOTE_PLACEHOLDER)).toBeVisible();

    // Letters go into the note, never to the chat: C and S are text here.
    await userEvent.keyboard("cuts");
    await expect.element(note()).toHaveValue("cuts");

    // Tab stays in the bar (S7V-104): past the note it comes round to the first tool.
    await userEvent.tab();
    await expect.element(tools.getByRole("button", { name: BOX })).toHaveFocus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    await expect.element(note()).toHaveFocus();
    // A typed note asks before Escape throws it away (S7V-104); No keeps it, and the keys.
    confirm.request.mockClear();
    confirm.request.mockResolvedValueOnce(false);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(confirm.request).toHaveBeenCalledWith(
        "Discard this comment? Its note and marks will be lost.",
        { variant: "destructive", confirmLabel: "Discard" },
      ),
    );
    await expect.element(note()).toHaveValue("cuts");
    await expect.element(note()).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("tablist", { name: "Editor views" })).toBeVisible();
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    expect(commands.create).not.toHaveBeenCalled();
    // The keys go back to the player, so the next C is the Editor's again.
    await expect.poll(() => document.activeElement).toBe(player());
    await userEvent.keyboard("c");
    await expect.element(note()).toHaveValue("");

    // Escape that only ends an input method's composition leaves the comment as it is.
    await userEvent.keyboard("ni");
    await act(() =>
      note()
        .element()
        .dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            isComposing: true,
            bubbles: true,
            cancelable: true,
          }),
        ),
    );
    await expect.element(note()).toHaveValue("ni");
    await userEvent.keyboard("{Escape}");
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
  });

  // UX re-check: the press that opens the real discard dialog must not also close it.
  it("keeps the real discard dialog open after Escape, and Discard leaves the comment", async () => {
    await page.viewport(1440, 900);
    reset();
    const actual =
      await vi.importActual<typeof import("../../confirmDialog")>("../../confirmDialog");
    confirm.request.mockImplementation(
      (message, options) => actual.requestConfirmDialog(message, options) ?? Promise.resolve(false),
    );
    try {
      await using _screen = await render(
        <>
          {stage()}
          <ConfirmDialogHost />
        </>,
        { router: false },
      );
      await expect.element(commentButton()).toBeVisible();
      await pressC();
      await expect.element(note()).toHaveFocus();
      await userEvent.keyboard("cuts");
      await userEvent.keyboard("{Escape}");
      const dialog = page.getByRole("alertdialog");
      await expect.element(dialog).toBeVisible();
      await expect.element(dialog.getByText("Discard this comment?")).toBeVisible();
      // Escape in the dialog keeps the comment.
      await userEvent.keyboard("{Escape}");
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(note()).toHaveValue("cuts");
      await userEvent.keyboard("{Escape}");
      await dialog.getByRole("button", { name: "Discard" }).click();
      await expect.poll(() => document.querySelector("[data-testid=comment-bar]")).toBeNull();
    } finally {
      confirm.request.mockImplementation(async () => true);
    }
  });

  it("keeps plain C and S in the Editor: the chat's type-to-focus leaves them alone", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout();
    await expect.element(commentButton()).toBeVisible();
    const seen: Array<readonly [string, boolean]> = [];
    const listen = (event: KeyboardEvent) =>
      seen.push([event.key, shouldTypeToFocusComposer(event)]);
    window.addEventListener("keydown", listen, true);
    try {
      await act(() =>
        document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")!.focus(),
      );
      await userEvent.keyboard("s");
      await userEvent.keyboard("c");
      await expect.element(note()).toHaveFocus();
    } finally {
      window.removeEventListener("keydown", listen, true);
    }
    expect(seen).toEqual([
      ["s", false],
      ["c", false],
    ]);
    // An empty comment goes without asking.
    confirm.request.mockClear();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox", { name: "Comment", exact: true }).query()).toBeNull();
    expect(confirm.request).not.toHaveBeenCalled();
  });

  it.for([
    ["the dimmed timeline", "[data-testid=editor-timeline]"],
    ["the dimmed player controls", "[role=group][aria-label^=Player] > [inert]"],
    ["the panel's own background", null],
    ["the comment bar's label", "[data-testid=comment-bar] span.tabular-nums"],
  ] as const)(
    "keeps the keys in the note after a click on %s, away from the chat box",
    async ([, selector]) => {
      for (const [w, h] of [
        [1180, 760],
        [1440, 900],
      ] as const) {
        await page.viewport(w, h);
        reset();
        await using screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        await pressC();
        await expect.element(screen.getByTestId("comment-still")).toBeVisible();
        await userEvent.keyboard("abc");

        // What waits is inert or takes no focus, so the press is aimed by position on the panel.
        const panel = screen.getByTestId("editor-panel");
        const box = panel.element().getBoundingClientRect();
        const waiting = selector === null ? null : document.querySelector<HTMLElement>(selector);
        if (selector !== null) expect(waiting).not.toBeNull();
        if (selector?.includes("comment-bar") === false) expect(waiting?.inert).toBe(true);
        const spot = waiting?.getBoundingClientRect();
        const position =
          spot === undefined
            ? { x: 3, y: box.height - 3 }
            : {
                x: spot.left + spot.width / 2 - box.left,
                y: spot.top + spot.height / 2 - box.top,
              };
        const seen: Array<readonly [string, boolean]> = [];
        const listen = (event: KeyboardEvent) =>
          seen.push([event.key, shouldTypeToFocusComposer(event)]);
        window.addEventListener("keydown", listen, true);
        try {
          await panel.click({ position });
          await expect.element(note()).toHaveFocus();
          await userEvent.keyboard("xs");
        } finally {
          window.removeEventListener("keydown", listen, true);
        }
        // Every letter is the note's; none was offered to the chat box.
        await expect.element(note()).toHaveValue("abcxs");
        expect(seen).toEqual([
          ["x", false],
          ["s", false],
        ]);
        await userEvent.keyboard("{Escape}");
        expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
        await expect.poll(() => document.activeElement).toBe(player());
      }
    },
  );

  it("saves one comment with its marks as shares of the frame and the picture with them burned in", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout();
    await act(() => requestPlayerSeek(projectKey, 90));
    await commentButton().click();
    await expect.element(screen.getByTestId("comment-still")).toBeVisible();

    await dragOnPicture([0.2, 0.1], [0.6, 0.3]);
    // Picking a tool, drawing and undoing with the mouse all hand the keys back to the note.
    await screen.getByRole("button", { name: ARROW, exact: true }).click();
    await expect.element(note()).toHaveFocus();
    await expect
      .element(screen.getByRole("button", { name: ARROW, exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await act(() => (document.activeElement as HTMLElement).blur());
    await dragOnPicture([0.9, 0.9], [0.5, 0.6]);
    await expect.element(note()).toHaveFocus();
    await screen.getByRole("button", { name: PEN, exact: true }).click();
    await dragOnPicture([0.1, 0.7], [0.3, 0.75]);
    expect(marks()).toEqual(["box", "arrow", "pen"]);
    await screen.getByRole("button", { name: "Undo last mark" }).click();
    expect(marks()).toEqual(["box", "arrow"]);
    await expect.element(note()).toHaveFocus();
    // From the keyboard a tool keeps focus, so the next Tab goes on along the toolbar.
    const boxTool = screen.getByRole("button", { name: BOX, exact: true });
    await act(() => (boxTool.element() as HTMLElement).focus());
    await userEvent.keyboard("{Enter}");
    await expect.element(boxTool).toHaveAttribute("aria-pressed", "true");
    await expect.element(boxTool).toHaveFocus();
    await act(() => (note().element() as HTMLElement).focus());

    await userEvent.keyboard("make this brighter");
    // Shift+Enter is a new line; Enter saves.
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    expect(commands.create).not.toHaveBeenCalled();
    await userEvent.keyboard("please{Enter}");
    await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
    const { input } = commands.create.mock.calls[0]![0] as {
      readonly input: {
        readonly timelineFrame: number;
        readonly baseRevision: number;
        readonly note: string;
        readonly annotation: ReadonlyArray<CommentShape>;
        readonly stillPng: string;
      };
    };
    expect(input).toMatchObject({
      projectId,
      timelineFrame: 90,
      baseRevision: 7,
      note: "make this brighter\nplease",
    });
    expect(isAnnotation(input.annotation)).toBe(true);
    expect(input.annotation).toHaveLength(2);
    const [box, arrow] = input.annotation;
    expect(box).toMatchObject({ _tag: "box" });
    if (box?._tag !== "box" || arrow?._tag !== "arrow") throw new Error("marks out of order");
    expect(box.x).toBeCloseTo(0.2, 2);
    expect(box.y).toBeCloseTo(0.1, 2);
    expect(box.w).toBeCloseTo(0.4, 2);
    expect(box.h).toBeCloseTo(0.2, 2);
    expect(arrow.x2).toBeCloseTo(0.5, 2);

    // The picture is the frame at its own size, with the box's edge in the marks' colour and
    // the frame untouched beside it.
    const edge = await pixelOf(input.stillPng, 0.4, 0.1);
    const inside = await pixelOf(input.stillPng, 0.25, 0.2);
    expect([edge.width, edge.height]).toEqual([540, 960]);
    expect([inside.r, inside.g, inside.b]).toEqual([40, 60, 90]);
    expect([edge.r, edge.g, edge.b]).not.toEqual([40, 60, 90]);
    // The marks' own token (S7V-123), still today's orange, so saved pictures don't change.
    const shown = getComputedStyle(document.documentElement).getPropertyValue("--comment-mark");
    const probe = document.createElement("canvas").getContext("2d")!;
    probe.fillStyle = shown;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    expect([r, g, b]).toEqual([254, 154, 0]);
    expect([edge.r, edge.g, edge.b]).toEqual([r, g, b]);
    // A dark edge runs along both sides of the colour, darker than the frame it is on.
    const down = await brightnessDown(input.stillPng, 0.4, 0.1, 12);
    const bright = down.findIndex((value) => value > 120);
    const lastBright = down.findLastIndex((value) => value > 120);
    const frame = Math.round((40 + 60 + 90) / 3);
    expect(bright).toBeGreaterThan(0);
    expect(Math.min(...down.slice(0, bright))).toBeLessThan(frame - 20);
    expect(Math.min(...down.slice(lastBright + 1))).toBeLessThan(frame - 20);

    // Back to the edit, on the Comments tab; nothing was asked of the edit.
    await expect
      .element(screen.getByRole("tab", { name: /^Comments/u }))
      .toHaveAttribute("aria-selected", "true");
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    expect(toasts.add).not.toHaveBeenCalled();
    // The keys are the player's again: Space plays, it does not start another comment, and the
    // Comment button's tooltip is not left over the picture.
    await expect.poll(() => document.activeElement).toBe(player());
    expect(page.getByText("Comment on this moment (C)").query()).toBeNull();
    await userEvent.keyboard(" ");
    await expect.element(screen.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    await userEvent.keyboard(" ");
  });

  it("gives the same marks at 1180 and at 1440 wide", async () => {
    const drawn: Array<ReadonlyArray<CommentShape>> = [];
    for (const [w, h] of [
      [1180, 760],
      [1440, 900],
    ] as const) {
      await page.viewport(w, h);
      reset();
      await using screen = await layout();
      await commentButton().click();
      await expect.element(screen.getByTestId("comment-still")).toBeVisible();
      await dragOnPicture([0.25, 0.25], [0.75, 0.5]);
      await note().fill("same place");
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
      drawn.push(
        (
          commands.create.mock.calls[0]![0] as {
            input: { annotation: ReadonlyArray<CommentShape> };
          }
        ).input.annotation,
      );
    }
    const [narrow, wide] = drawn;
    const first = narrow![0];
    const second = wide![0];
    if (first?._tag !== "box" || second?._tag !== "box") throw new Error("expected boxes");
    for (const key of ["x", "y", "w", "h"] as const) expect(first[key]).toBeCloseTo(second[key], 2);
  });

  it("holds ten marks and says so at the eleventh", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout();
    await commentButton().click();
    await expect.element(screen.getByTestId("comment-still")).toBeVisible();
    for (let index = 0; index < 11; index += 1) {
      await dragOnPicture([0.05 + index * 0.05, 0.1], [0.3 + index * 0.05, 0.4]);
    }
    expect(marks()).toHaveLength(10);
    await expect.element(screen.getByText(/up to 10 marks/u)).toBeVisible();
    await expect.element(screen.getByText("Comment at 0:00 · 10 of 10 marks")).toBeVisible();
    await screen.getByRole("button", { name: "Clear marks" }).click();
    expect(marks()).toEqual([]);
  });

  it("saves the note alone when the frame's picture fails, and asks for it only once", async () => {
    reset();
    commands.frameStill.mockImplementation(async () => ({
      _tag: "Failure",
      cause: Cause.fail(new Error("ffmpeg took too long")),
    }));
    await using screen = await layout();
    await commentButton().click();
    await expect.element(screen.getByText(STILL_FAILED_TEXT)).toBeVisible();
    for (const name of [BOX, ARROW, PEN]) {
      await expect.element(screen.getByRole("button", { name, exact: true })).toBeDisabled();
    }
    await note().fill("too dark here");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
    const { input } = commands.create.mock.calls[0]![0] as { input: Record<string, unknown> };
    expect(input).toEqual({ projectId, timelineFrame: 0, baseRevision: 7, note: "too dark here" });
    expect(commands.frameStill).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(toasts.add).toHaveBeenCalledWith(
        expect.objectContaining({ title: SAVED_WITHOUT_PICTURE }),
      ),
    );
  });

  it("lets a note be saved while a slow picture is still on its way", async () => {
    reset();
    commands.frameStill.mockImplementation(() => new Promise(() => {}));
    await using screen = await layout();
    await commentButton().click();
    await expect.element(screen.getByText(STILL_LOADING_TEXT)).toBeVisible();
    await expect.element(screen.getByRole("button", { name: BOX, exact: true })).toBeDisabled();
    await note().fill("the music is too loud");
    await screen.getByRole("button", { name: "Save comment" }).click();
    await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
    expect(
      (commands.create.mock.calls[0]![0] as { input: Record<string, unknown> }).input,
    ).not.toHaveProperty("stillPng");
    await vi.waitFor(() => expect(document.querySelector("[data-testid=comment-bar]")).toBeNull());
  });

  it("says at C that a gap has no clip to comment on, before anything is drawn", async () => {
    reset();
    await using _screen = await layout();
    // Frame 460 is in the gap between the two clips.
    await act(() => requestPlayerSeek(projectKey, 460));
    await pressC();
    expect(toasts.add).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: NO_CLIP_TITLE,
        description: NO_CLIP_TEXT,
      }),
    );
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    expect(commands.frameStill).not.toHaveBeenCalled();
    // On a clip the same key starts the comment.
    await act(() => requestPlayerSeek(projectKey, 480));
    await userEvent.keyboard("c");
    await expect.element(note()).toHaveFocus();
  });

  it("keeps the note when the store refuses: no clip after all, then an edit that moved on", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout();
    await act(() => requestPlayerSeek(projectKey, 90));
    await commentButton().click();
    await expect.element(screen.getByTestId("comment-still")).toBeVisible();
    const noClip =
      "There is no clip at this moment. Move to a moment with a clip and comment there.";
    commands.create.mockResolvedValueOnce(refused("no-clip", noClip));
    await note().fill("add a clip here");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText(noClip)).toBeVisible();
    await expect.element(note()).toHaveValue("add a clip here");

    // The assistant changes the edit meanwhile: the frame is read again, once, in the new edit.
    commands.create.mockResolvedValueOnce(
      refused(
        "edit-changed",
        "The edit changed while you were writing. Check the moment and save the comment again.",
      ),
    );
    setEdit(PORTRAIT, 8);
    await screen.rerender(stage());
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByText(/The edit changed while you were writing/u))
      .toBeVisible();
    await vi.waitFor(() => expect(commands.frameStill).toHaveBeenCalledTimes(2));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(3));
    expect(commands.create.mock.calls[2]![0]).toMatchObject({
      input: { baseRevision: 8, note: "add a clip here" },
    });
  });

  it("drops a save that comes back after its comment was left", async () => {
    reset();
    await using screen = await layout();
    await act(() => requestPlayerSeek(projectKey, 90));
    await pressC();
    await expect.element(screen.getByTestId("comment-still")).toBeVisible();

    // Esc while the picture is being made: nothing is saved.
    const picture = deferred<void>();
    burn.hold = picture.promise;
    await userEvent.keyboard("too dark{Enter}");
    await expect.element(screen.getByRole("status", { name: "Saving the comment" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    await act(async () => {
      picture.resolve();
      await burn.last;
    });
    expect(commands.create).not.toHaveBeenCalled();

    // Esc while the store answers, and a new comment begun elsewhere: the old save's refusal
    // must not read the old frame into the new comment, nor its success close it.
    for (const answer of [
      refused("edit-changed", "The edit changed while you were writing."),
      success(view({ frame: 90 })),
    ]) {
      commands.create.mockReset();
      const store = deferred<typeof answer>();
      commands.create.mockReturnValueOnce(store.promise);
      await act(() => requestPlayerSeek(projectKey, 90));
      await pressC();
      await expect.element(screen.getByTestId("comment-still")).toBeVisible();
      await userEvent.keyboard("old note{Enter}");
      await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
      await userEvent.keyboard("{Escape}");
      await act(() => requestPlayerSeek(projectKey, 200));
      await pressC();
      await expect.element(screen.getByTestId("comment-still")).toBeVisible();
      await userEvent.keyboard("new note");
      const stills = commands.frameStill.mock.calls.length;
      await act(async () => {
        store.resolve(answer);
        await store.promise;
      });
      expect(commands.frameStill).toHaveBeenCalledTimes(stills);
      expect(commands.frameStill.mock.lastCall![0]).toMatchObject({
        input: { timelineFrame: 200 },
      });
      await expect.element(note()).toHaveValue("new note");
      await expect.element(screen.getByText("Comment at 0:06")).toBeVisible();
      expect(screen.getByText(/The edit changed/u).query()).toBeNull();
      await userEvent.keyboard("{Escape}");
      await expect
        .element(screen.getByRole("tab", { name: "Versions" }))
        .toHaveAttribute("aria-selected", "true");
    }
  });

  it("turns Comment off, with the reason, while a version or a clip from Media plays", async () => {
    reset();
    setComments([view({ frame: 360 })]);
    const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
    for (const source of [
      { kind: "version", n: 3, document: ready.snapshot.document },
      { kind: "clip", mediaId: "clip-1" },
    ] as const) {
      useEditPlayerStore.getState().setSource(projectKey, source);
      await using screen = await layout();
      const button = commentButton();
      await expect.element(button).toHaveAttribute("aria-disabled", "true");
      await expect
        .element(button)
        .toHaveAccessibleName(`Comment on this moment. ${COMMENT_OFF_TEXT}.`);
      await button.hover();
      await expect.element(page.getByText(COMMENT_OFF_TEXT, { exact: true })).toBeVisible();
      await button.click({ force: true });
      await pressC();
      expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
      expect(commands.frameStill).not.toHaveBeenCalled();
      // The palette's "Add comment at playhead" is not offered, and the main edit's pins are
      // not laid over another timeline.
      expect(useCommentCommand.getState().start).toBeNull();
      expect(document.querySelector("[data-timeline-pin]")).toBeNull();
      // The way back is the one the Editor already has.
      await expect
        .element(
          screen.getByRole("button", {
            name: source.kind === "version" ? "Back to main" : "Back to edit",
          }),
        )
        .toBeVisible();
    }
    useEditPlayerStore.getState().setSource(projectKey, { kind: "edit" });
  });

  it.each([
    [1180, 760, "9:16", PORTRAIT],
    [1440, 900, "9:16", PORTRAIT],
    [1180, 760, "16:9", LANDSCAPE],
    [1440, 900, "16:9", LANDSCAPE],
  ] as const)(
    "comment mode at %ix%i gives a %s picture its room and gives it back",
    async (w, h, shape, canvas) => {
      await page.viewport(w, h);
      reset(canvas);
      localStorage.setItem("editor-timeline-height:v1", "272");
      using _height = {
        [Symbol.dispose]: () => localStorage.removeItem("editor-timeline-height:v1"),
      };
      await using screen = await layout();
      await expect.element(commentButton()).toBeVisible();
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      // The stored height is one the viewer dragged the timeline to. The panel clamps it once it
      // has measured itself: then the player has its share, the timeline is inside the panel and
      // the tabs have a whole row or none.
      const panelBox = () => box("[data-testid=editor-panel]");
      await expect
        .poll(() => {
          const area = document.querySelector<HTMLElement>("[data-testid=editor-player-area]")!;
          const room = document.querySelector<HTMLElement>("[data-testid=editor-tab-room]")!;
          return (
            area.style.minHeight !== "" &&
            box("[data-testid=editor-timeline]").bottom <= panelBox().bottom + 0.5 &&
            (room.hidden || room.getBoundingClientRect().height >= 62)
          );
        })
        .toBe(true);
      const before = { picture: picture(), timeline: box("[data-testid=editor-timeline]") };
      await commentButton().click();
      await expect.element(screen.getByTestId("comment-still")).toBeVisible();
      const editor = box("[data-testid=editor-panel]");
      const bar = box("[data-testid=comment-bar]");
      const timeline = box("[data-testid=editor-timeline]");
      const shown = picture();
      if (shape === "9:16") {
        expect(shown.height).toBeGreaterThanOrEqual(360);
        expect(shown.height).toBeGreaterThan(before.picture.height);
      } else {
        expect(shown.width).toBeGreaterThanOrEqual((editor.width - 16) * 0.95);
      }
      expect(shown.width / shown.height).toBeCloseTo(canvas.width / canvas.height, 1);
      // The tools and the note sit between the picture and the timeline, all inside the panel.
      expect(shown.bottom).toBeLessThanOrEqual(bar.top);
      expect(bar.bottom).toBeLessThanOrEqual(timeline.top);
      expect(timeline.bottom).toBeLessThanOrEqual(editor.bottom + 0.5);
      expect(
        document.querySelector("[data-timeline-ruler]")!.getBoundingClientRect().height,
      ).toBeGreaterThan(0);
      await userEvent.keyboard("{Escape}");
      await expect.element(screen.getByRole("tablist", { name: "Editor views" })).toBeVisible();
      await expect
        .poll(() => box("[data-testid=editor-timeline]").height)
        .toBe(before.timeline.height);
      await expect.poll(() => picture().height).toBeCloseTo(before.picture.height, 0);
    },
  );

  it("pins each comment that still plays on the ruler, and a pin jumps to it and shows its marks", async () => {
    reset();
    const boxed = view({
      frame: 360,
      note: "cut this look-away",
      annotation: [{ _tag: "box", x: 0.2, y: 0.2, w: 0.4, h: 0.3 }],
    });
    setComments([
      boxed,
      view({ frame: 600, note: "caption too small", state: "sent" }),
      view({
        frame: 150,
        note: "trim the start",
        state: "resolved",
        fixed: { version: 15, note: "Trimmed 2 s" },
      }),
      view({ frame: { cutIn: 16 }, note: "this laugh" }),
      view({ frame: 700, note: "never mind", state: "dismissed" }),
    ]);
    const seeks: number[] = [];
    const stop = subscribePlayerSeek(projectKey, (frame) => seeks.push(frame));
    try {
      await using screen = await layout();
      const pins = screen.getByRole("group", { name: "Comments on the timeline" });
      await expect.element(pins).toBeInTheDocument();
      const names = pins
        .getByRole("button")
        .elements()
        .map((pin) => pin.getAttribute("aria-label"));
      expect(names.toSorted()).toEqual(
        [
          "Comment at 0:05: trim the start",
          "Comment at 0:12: cut this look-away",
          "Comment at 0:20: caption too small",
        ].toSorted(),
      );
      // Pins are beside the ruler's slider, never inside it, and one of them takes Tab.
      const slider = document.querySelector("[role=slider][aria-label=Playhead]")!;
      expect(slider.querySelector("[data-timeline-pin]")).toBeNull();
      expect(
        pins
          .getByRole("button")
          .elements()
          .filter((pin) => (pin as HTMLElement).tabIndex === 0),
      ).toHaveLength(1);
      const pin = pins.getByRole("button", { name: "Comment at 0:12: cut this look-away" });
      const pinBox = pin.element().getBoundingClientRect();
      expect(pinBox.width).toBeGreaterThanOrEqual(24);
      expect(pinBox.height).toBeGreaterThanOrEqual(24);
      expect(pin.element().getAttribute("data-state")).toBe("open");

      await pin.click();
      // One seek, to the comment: the press did not also scrub the ruler under the pin.
      expect(seeks).toEqual([360]);
      await expect
        .element(screen.getByRole("tab", { name: "Comments, 2 waiting" }))
        .toHaveAttribute("aria-selected", "true");
      await expect
        .element(
          screen.getByRole("img", { name: "Marks of the comment at 0:12: cut this look-away" }),
        )
        .toBeInTheDocument();
      expect(
        document.querySelector(`[data-comment="${boxed.comment.id}"]`)!.getAttribute("data-shown"),
      ).toBe("true");
      // Playing on takes the marks off the picture.
      await act(() => requestPlayerSeek(projectKey, 420));
      expect(screen.getByRole("img", { name: /^Marks of the comment/u }).query()).toBeNull();

      // Arrow keys walk the pins in the order they sit on the ruler, whatever order they were
      // made in.
      const first = pins.getByRole("button", { name: "Comment at 0:05: trim the start" });
      await act(() => (first.element() as HTMLElement).focus());
      const walked: Array<string | null> = [];
      for (const key of ["{ArrowRight}", "{ArrowRight}", "{ArrowRight}", "{ArrowLeft}"]) {
        await userEvent.keyboard(key);
        walked.push(document.activeElement?.getAttribute("aria-label") ?? null);
      }
      expect(walked).toEqual([
        "Comment at 0:12: cut this look-away",
        "Comment at 0:20: caption too small",
        "Comment at 0:20: caption too small",
        "Comment at 0:12: cut this look-away",
      ]);
      expect(seeks).toEqual([360, 420]);
      // A pin keeps its arrows, but S still splits at the playhead (S7V-104).
      commands.apply.mockClear();
      await userEvent.keyboard("s");
      await vi.waitFor(() =>
        expect(commands.apply).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              ops: [expect.objectContaining({ _tag: "splitItem", atFrame: 420 })],
            }),
          }),
        ),
      );
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "Comment at 0:12: cut this look-away",
      );
    } finally {
      stop();
    }
  });

  it("keeps focus in the list after a row's action, so the next C is still the Editor's", async () => {
    reset();
    const early = view({ frame: 150, note: "trim the start" });
    const late = view({ frame: 360, note: "cut this look-away" });
    setComments([early, late]);
    for (const command of [commands.update, commands.remove, commands.reopen, commands.dismiss]) {
      command.mockResolvedValue(success(early));
    }
    await using screen = await layout();
    await screen.getByRole("tab", { name: "Comments, 2 waiting" }).click();
    /** The store's answer arrives as a new list. */
    const listBecomes = async (comments: ReadonlyArray<CommentView>) => {
      setComments(comments);
      await screen.rerender(stage());
    };
    /** C from where focus is: comment mode opens, and Esc leaves it. */
    const cStartsAComment = async () => {
      await userEvent.keyboard("c");
      await expect.element(note()).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    };

    // Dismiss and Reopen take their own button away: the row keeps focus.
    await screen.getByRole("button", { name: "Dismiss comment at 0:05" }).click();
    await vi.waitFor(() => expect(commands.dismiss).toHaveBeenCalledTimes(1));
    await listBecomes([withState(early, "dismissed"), late]);
    expect(screen.getByRole("button", { name: "Dismiss comment at 0:05" }).query()).toBeNull();
    expect(document.activeElement).toBe(mainOf(early));
    await cStartsAComment();
    await screen.getByRole("button", { name: "Reopen comment at 0:05" }).click();
    await vi.waitFor(() => expect(commands.reopen).toHaveBeenCalledTimes(1));
    await listBecomes([early, late]);
    expect(document.activeElement).toBe(mainOf(early));

    // The note's editor gives focus back to its row, saved or left.
    await screen.getByRole("button", { name: "Edit comment at 0:05" }).click();
    await userEvent.keyboard("{Escape}");
    expect(document.activeElement).toBe(mainOf(early));
    await screen.getByRole("button", { name: "Edit comment at 0:05" }).click();
    await userEvent.keyboard("trim two seconds{Enter}");
    await vi.waitFor(() => expect(commands.update).toHaveBeenCalledTimes(1));
    await expect.poll(() => document.activeElement).toBe(mainOf(early));
    await userEvent.keyboard("s");
    expect(document.activeElement).toBe(mainOf(early));

    // Delete moves focus to the row that follows, and from the last row to the empty line.
    await screen.getByRole("button", { name: "Delete comment at 0:05" }).click();
    await vi.waitFor(() => expect(commands.remove).toHaveBeenCalledTimes(1));
    await listBecomes([late]);
    expect(document.activeElement).toBe(mainOf(late));
    await cStartsAComment();
    await screen.getByRole("tab", { name: "Comments, 1 waiting" }).click();
    await screen.getByRole("button", { name: "Delete comment at 0:12" }).click();
    await vi.waitFor(() => expect(commands.remove).toHaveBeenCalledTimes(2));
    await listBecomes([]);
    expect(document.activeElement).toBe(document.querySelector("[data-comments-empty]"));
    await cStartsAComment();
  });

  it("shows comments that share a frame as two dots, and says how many on the pin", async () => {
    reset();
    const one = view({ frame: 300, note: "first" });
    const two = view({ frame: 300, note: "second" });
    setComments([view({ frame: 600, note: "later" }), two, one]);
    await using screen = await layout();
    const pins = screen.getByRole("group", { name: "Comments on the timeline" });
    await expect.element(pins).toBeInTheDocument();
    const buttons = () => pins.getByRole("button").elements() as HTMLElement[];
    expect(buttons().map((pin) => pin.getAttribute("aria-label"))).toEqual([
      "Comment at 0:10: first",
      "Comment at 0:10: second",
      "Comment at 0:20: later",
    ]);
    const [left, right] = buttons().map((pin) => pin.getBoundingClientRect());
    expect(right!.left - left!.left).toBe(5);
    // The spot is the first comment's; the second keeps the sliver its dot adds on the right.
    const under = (x: number) =>
      document
        .elementFromPoint(x, left!.top + left!.height / 2)
        ?.closest("[data-timeline-pin]")
        ?.getAttribute("aria-label");
    expect(under(left!.left + 12)).toBe("Comment at 0:10: first");
    expect(under(right!.right - 2)).toBe("Comment at 0:10: second");
    const first = pins.getByRole("button", { name: "Comment at 0:10: first" });
    await first.hover();
    await expect.element(page.getByText("2 comments at 0:10")).toBeVisible();
    await first.click();
    expect(commentRow(one).getAttribute("data-shown")).toBe("true");
    expect(commentRow(two).getAttribute("data-shown")).toBe("false");
  });

  it("fits a comment's row in the tab's one row, with or without a status line", async () => {
    await page.viewport(1180, 760);
    reset();
    const long = "this caption is too small to read on a phone and it sits over the speaker's face";
    setComments([
      view({ frame: 30, note: long }),
      view({ frame: 150, note: long, state: "resolved", fixed: { version: 15, note: long } }),
      view({ frame: { cutIn: 16 }, note: long }),
    ]);
    await using screen = await layout();
    await screen.getByRole("tab", { name: /^Comments/u }).click();
    await expect.element(screen.getByRole("list", { name: "Comments" })).toBeVisible();
    const rows = [...document.querySelectorAll<HTMLElement>("[data-comment]")];
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(60);
  });

  it("gives the chat its room back however a wide picture's comment ends", async () => {
    await page.viewport(1180, 760);
    reset(LANDSCAPE);
    // The Editor is open in both chats' panels, as it is whenever this panel is on screen.
    for (const thread of [threadA, threadB]) {
      useRightPanelStore.getState().openEditor(thread, projectId);
    }
    const start = async () => {
      await commentButton().click();
      await expect.element(page.getByTestId("comment-still")).toBeVisible();
    };
    {
      await using screen = await layout(threadA);
      await expect.element(commentButton()).toBeVisible();
      await expect
        .poll(
          () =>
            document.querySelector<HTMLElement>("[data-testid=editor-player-area]")!.style
              .minHeight,
        )
        .not.toBe("");
      const narrow = picture().width;
      // Saved or left: the panel widens for the picture, then goes back.
      await start();
      expect(maximized(threadA)).toBe(true);
      await expect.poll(() => picture().width).toBeGreaterThan(narrow);
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => maximized(threadA)).toBe(false);
      await expect.poll(() => picture().width).toBeCloseTo(narrow, 0);
      await start();
      await note().fill("crop tighter");
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
      await expect.poll(() => maximized(threadA)).toBe(false);

      // The Editor moves to another chat with the comment open.
      await start();
      expect(maximized(threadA)).toBe(true);
      await screen.rerender(stage(threadB));
      expect(maximized(threadA)).toBe(false);
      expect(maximized(threadB)).toBe(false);
      await userEvent.keyboard("{Escape}");

      // The comment is hidden because the edit can no longer take one.
      await screen.rerender(stage(threadA));
      await start();
      expect(maximized(threadA)).toBe(true);
      const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
      await act(() =>
        useEditPlayerStore
          .getState()
          .setSource(projectKey, { kind: "version", n: 3, document: ready.snapshot.document }),
      );
      await expect.poll(() => maximized(threadA)).toBe(false);
      await act(() => useEditPlayerStore.getState().setSource(projectKey, { kind: "edit" }));
      await userEvent.keyboard("{Escape}");

      // The Editor closes with the comment open.
      await start();
      expect(maximized(threadA)).toBe(true);
    }
    expect(maximized(threadA)).toBe(false);

    // A panel the creator widened themselves stays wide.
    useRightPanelStore.getState().setMaximized(threadA, true);
    {
      await using _screen = await layout(threadA);
      await start();
      await userEvent.keyboard("{Escape}");
      expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    }
    expect(maximized(threadA)).toBe(true);
    useRightPanelStore.getState().setMaximized(threadA, false);
  });

  it("offers the palette's Add comment at playhead while the edit can take a comment", async () => {
    reset();
    expect(useCommentCommand.getState().start).toBeNull();
    {
      await using screen = await layout();
      await expect.element(commentButton()).toBeVisible();
      await act(() => requestPlayerSeek(projectKey, 372));
      const { start } = useCommentCommand.getState();
      expect(start).not.toBeNull();
      await act(() => start!());
      await expect.element(screen.getByText("Comment at 0:12")).toBeVisible();
      await expect.element(note()).toHaveFocus();
      // Not offered a second time while one is being written.
      expect(useCommentCommand.getState().start).toBeNull();
    }
    expect(useCommentCommand.getState().start).toBeNull();
  });

  it("folds the speech model's notice into an icon when it would hide the tabs", async () => {
    reset();
    state.speech = {
      profiles: {
        default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready: false },
        light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
      },
      recommended: "default",
      consent: "unasked",
      loadedProfile: null,
    } as TranscribeModelsStatus;
    useSpeechModelRequests.getState().request(EnvironmentId.make("env-1"));
    const within = (inner: Element, outer: Element) => {
      const a = inner.getBoundingClientRect();
      const b = outer.getBoundingClientRect();
      return a.height > 0 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
    };
    const tabRoom = () => document.querySelector<HTMLElement>("[data-testid=editor-tab-room]")!;

    // At the smallest window the notice's line would leave the tabs no row: it folds.
    await page.viewport(1180, 760);
    {
      await using screen = await layout();
      const folded = screen.getByRole("button", { name: SPEECH_MODEL_FOLDED });
      await expect.element(folded).toBeVisible();
      expect(screen.getByRole("region", { name: "Speech model" }).query()).toBeNull();
      expect(document.querySelector("[data-testid=editor-tabs-hint]")).toBeNull();
      // Beside Comment, in the header.
      expect(
        folded.element().compareDocumentPosition(commentButton().element()) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      // A saved comment is shown: its row is whole in the tab's room, under the picture.
      await pressC();
      await expect.element(screen.getByTestId("comment-still")).toBeVisible();
      expect(screen.getByRole("button", { name: SPEECH_MODEL_FOLDED }).query()).toBeNull();
      const saved = view({ frame: 0, note: "make this brighter" });
      commands.create.mockResolvedValueOnce(success(saved));
      await userEvent.keyboard("make this brighter{Enter}");
      await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
      setComments([saved]);
      await screen.rerender(stage());
      await expect
        .element(screen.getByRole("tab", { name: "Comments, 1 waiting" }))
        .toHaveAttribute("aria-selected", "true");
      await expect.poll(() => within(commentRow(saved), tabRoom())).toBe(true);
      await expect.element(folded).toBeVisible();
      // The notice's action is one press away, with "Not now" in the same dialog.
      await folded.click();
      await expect.element(page.getByRole("dialog")).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Not now" })).toBeVisible();
    }

    // With room for both, the notice stays a line and the tabs keep their row.
    await page.viewport(1440, 1100);
    {
      await using screen = await layout();
      await expect.element(screen.getByText(SPEECH_MODEL_PROMPT)).toBeVisible();
      await expect.element(screen.getByRole("region", { name: "Speech model" })).toBeVisible();
      expect(screen.getByRole("button", { name: SPEECH_MODEL_FOLDED }).query()).toBeNull();
      expect(tabRoom().hidden).toBe(false);
    }
  });

  it("lists comments along the timeline with cut ones last, and each state's own actions", async () => {
    reset();
    const open = view({ frame: 360, note: "cut this look-away" });
    const sent = view({ frame: 600, note: "caption too small", state: "sent" });
    const fixed = view({
      frame: 150,
      note: "trim the start",
      state: "resolved",
      fixed: { version: 15, note: "Trimmed 2 s off the start" },
    });
    const cut = view({ frame: { cutIn: 16 }, note: "this laugh" });
    const plain = view({ frame: 30, note: "too dark", picture: false });
    setComments([open, sent, fixed, cut, plain]);
    for (const command of [commands.update, commands.remove, commands.reopen, commands.dismiss]) {
      command.mockResolvedValue(success(open));
    }
    await using screen = await layout();
    await screen.getByRole("tab", { name: "Comments, 3 waiting" }).click();
    const list = screen.getByRole("list", { name: "Comments" });
    const rows = () => list.getByRole("listitem").elements();
    await expect.poll(() => rows().length).toBe(5);
    expect(rows().map((row) => row.getAttribute("data-comment"))).toEqual(
      [plain, fixed, open, sent, cut].map((entry) => entry.comment.id),
    );
    const row = (entry: CommentView) =>
      page.elementLocator(document.querySelector(`[data-comment="${entry.comment.id}"]`)!);
    const actions = (entry: CommentView) =>
      row(entry)
        .getByRole("button")
        .elements()
        .map((button) => button.getAttribute("aria-label"))
        .filter(
          (label) =>
            label !== null &&
            !label.startsWith("Go to") &&
            !label.startsWith("Show the picture") &&
            !label.startsWith("Cut comment"),
        );
    expect(actions(open)).toEqual([
      "Edit comment at 0:12",
      "Dismiss comment at 0:12",
      "Delete comment at 0:12",
    ]);
    expect(actions(sent)).toEqual(["Dismiss comment at 0:20", "Delete comment at 0:20"]);
    expect(actions(fixed)).toEqual([
      "Fixed in v15. Show v15 in Versions",
      "Reopen comment at 0:05",
      "Dismiss comment at 0:05",
      "Delete comment at 0:05",
    ]);
    await expect
      .element(row(fixed).getByText("Trimmed 2 s off the start", { exact: true }))
      .toBeVisible();
    await expect.element(row(cut).getByText("This moment was cut in v16")).toBeVisible();
    await expect.element(row(cut).getByText("this laugh")).toBeVisible();
    await expect.element(row(plain).getByText("Saved without a picture")).toBeInTheDocument();
    // A picture is fetched once its row shows, and opens full size.
    expect(commands.still).not.toHaveBeenCalledWith(
      expect.objectContaining({ input: { projectId, commentId: sent.comment.id } }),
    );
    await act(() => row(open).element().scrollIntoView());
    await vi.waitFor(() =>
      expect(commands.still).toHaveBeenCalledWith({
        environmentId,
        input: { projectId, commentId: open.comment.id },
      }),
    );
    expect(commands.still).not.toHaveBeenCalledWith(
      expect.objectContaining({ input: { projectId, commentId: plain.comment.id } }),
    );
    await row(open)
      .getByRole("button", { name: /^Show the picture of the comment at 0:12/u })
      .click();
    await expect
      .element(page.getByRole("img", { name: "The frame of the comment at 0:12, with its marks" }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");

    // One Tab stop for the list; the arrows move between rows.
    const mains = () => [...document.querySelectorAll<HTMLElement>("[data-comment-main]")];
    expect(mains().filter((main) => main.tabIndex === 0)).toHaveLength(1);
    await act(() => mains()[0]!.focus());
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(document.activeElement).toBe(mains()[2]);
    expect(mains().filter((main) => main.tabIndex === 0)).toEqual([mains()[2]]);

    // Edit the note in place, then delete the comment after a confirmation.
    await row(open).getByRole("button", { name: "Edit comment at 0:12" }).click();
    const editor = page.getByRole("textbox", { name: "Note of the comment at 0:12" });
    await editor.fill("cut this look-away, and the breath");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(commands.update).toHaveBeenCalledWith({
        environmentId,
        input: {
          projectId,
          commentId: open.comment.id,
          note: "cut this look-away, and the breath",
        },
      }),
    );
    await row(open).getByRole("button", { name: "Delete comment at 0:12" }).click();
    await vi.waitFor(() =>
      expect(commands.remove).toHaveBeenCalledWith({
        environmentId,
        input: { projectId, commentId: open.comment.id },
      }),
    );
    expect(confirm.request).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("Delete this comment?"),
      { variant: "destructive", confirmLabel: "Delete" },
    );
    await row(fixed).getByRole("button", { name: "Reopen comment at 0:05" }).click();
    await row(sent).getByRole("button", { name: "Dismiss comment at 0:20" }).click();
    await vi.waitFor(() => {
      expect(commands.reopen).toHaveBeenCalledWith({
        environmentId,
        input: { projectId, commentId: fixed.comment.id },
      });
      expect(commands.dismiss).toHaveBeenCalledWith({
        environmentId,
        input: { projectId, commentId: sent.comment.id },
      });
    });
  });

  it("says what to do when there are no comments, and when a damaged list started again", async () => {
    reset();
    setComments([], "The saved comments could not be read.");
    await using screen = await layout();
    await screen.getByRole("tab", { name: "Comments", exact: true }).click();
    await expect.element(screen.getByText(COMMENTS_EMPTY_TEXT)).toBeVisible();
    await expect.element(screen.getByText(COMMENTS_DAMAGED_TEXT)).toBeVisible();
    await screen.unmount();

    // With no comments the one sentence is read whole in the one row the tabs get.
    for (const [w, h] of [
      [1180, 760],
      [1440, 900],
    ] as const) {
      await page.viewport(w, h);
      setComments([]);
      await using empty = await layout();
      await empty.getByRole("tab", { name: "Comments", exact: true }).click();
      const line = empty.getByText(COMMENTS_EMPTY_TEXT);
      await expect.element(line).toBeVisible();
      expect(COMMENTS_EMPTY_TEXT).toBe(
        "No comments yet. Pause the video and press C to leave one.",
      );
      const room = document.querySelector("[data-testid=editor-tab-room]")!.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(line.element());
      const box = text.getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(room.top);
      expect(box.bottom).toBeLessThanOrEqual(room.bottom);
    }
    await page.viewport(1440, 900);
    // Four tabs fit the panel on one line, with the count at its cap.
    setComments(Array.from({ length: 120 }, (_, index) => view({ frame: index * 5 })));
    await using crowded = await layout();
    const tabs = crowded.getByRole("tablist", { name: "Editor views" }).getByRole("tab").elements();
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Versions",
      "Comments · 99+ waiting",
      "Transcript",
      "Media",
    ]);
    const tops = new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().top)));
    expect(tops.size).toBe(1);
  });

  // The UX gate's screenshots (S7V-083), with synthetic pictures only.
  describe("screenshots", () => {
    const sizes = [
      ["dark", 1440, 900],
      ["light", 1440, 900],
      ["dark", 1180, 760],
      ["light", 1180, 760],
    ] as const;
    /** The dialog has finished fading in, so the screenshot shows it as the viewer sees it. */
    const dialogSettled = () =>
      expect
        .poll(() => {
          const dialog = document.querySelector("[role=dialog]");
          return dialog === null ? null : getComputedStyle(dialog).opacity;
        })
        .toBe("1");
    const several = () => {
      setComments([
        view({
          frame: 360,
          note: "cut this look-away",
          annotation: [{ _tag: "box", x: 0.3, y: 0.25, w: 0.4, h: 0.45 }],
        }),
        view({ frame: 600, note: "this caption is too small to read on a phone", state: "sent" }),
        view({
          frame: 150,
          note: "trim the start",
          state: "resolved",
          fixed: { version: 15, note: "Trimmed 2 s off the start" },
        }),
        view({ frame: { cutIn: 16 }, note: "this laugh is too long" }),
        view({ frame: 30, note: "too dark here", picture: false }),
      ]);
    };

    it.each(sizes)(
      "comment mode with each tool, the note and a slow picture (%s, %i)",
      async (name, w, h) => {
        await page.viewport(w, h);
        using _theme = theme(name);
        reset();
        several();
        await using screen = await layout();
        await page.screenshot({ path: `${SHOTS}/01-editor-with-pins-${name}-${w}.png` });
        await commentButton().click();
        await expect.element(screen.getByTestId("comment-still")).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/02-comment-mode-empty-${name}-${w}.png` });
        await dragOnPicture([0.3, 0.25], [0.7, 0.7]);
        await page.screenshot({ path: `${SHOTS}/03-comment-mode-box-${name}-${w}.png` });
        await screen.getByRole("button", { name: ARROW, exact: true }).click();
        await dragOnPicture([0.9, 0.95], [0.72, 0.84]);
        await page.screenshot({ path: `${SHOTS}/04-comment-mode-arrow-${name}-${w}.png` });
        await screen.getByRole("button", { name: PEN, exact: true }).click();
        await dragOnPicture([0.1, 0.1], [0.25, 0.12]);
        await note().fill("make this brighter");
        await page.screenshot({ path: `${SHOTS}/05-comment-mode-pen-and-note-${name}-${w}.png` });
        await screen.getByRole("button", { name: BOX, exact: true }).hover();
        await expect.element(page.getByText(BOX, { exact: true })).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/05b-tool-tooltip-above-${name}-${w}.png` });
      },
    );

    it.each(sizes)(
      "comment mode while the picture is slow, and without one (%s, %i)",
      async (name, w, h) => {
        await page.viewport(w, h);
        using _theme = theme(name);
        reset();
        several();
        await using screen = await layout();
        commands.frameStill.mockImplementation(() => new Promise(() => {}));
        await commentButton().click();
        await expect.element(screen.getByText(STILL_LOADING_TEXT)).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/06-comment-mode-getting-frame-${name}-${w}.png` });
        await userEvent.keyboard("{Escape}");

        commands.frameStill.mockImplementation(async () => ({
          _tag: "Failure",
          cause: Cause.fail(new Error("ffmpeg took too long")),
        }));
        await commentButton().click();
        await expect.element(screen.getByText(STILL_FAILED_TEXT)).toBeVisible();
        await note().fill("too dark here");
        await page.screenshot({ path: `${SHOTS}/07-comment-mode-no-picture-${name}-${w}.png` });
      },
    );

    it.each(sizes)("the Comments tab and a shown comment (%s, %i)", async (name, w, h) => {
      await page.viewport(w, h);
      using _theme = theme(name);
      reset();
      await using empty = await layout();
      await empty.getByRole("tab", { name: "Comments", exact: true }).click();
      await expect.element(empty.getByText(COMMENTS_EMPTY_TEXT)).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/08-comments-empty-${name}-${w}.png` });
      await empty.unmount();

      several();
      await using screen = await layout();
      await screen.getByRole("tab", { name: /^Comments/u }).click();
      // The tab shows whole rows of what the player and the timeline leave: one, at these sizes.
      const scrollTo = (text: string) =>
        act(() =>
          [
            ...document.querySelectorAll<HTMLElement>(
              "[role=list][aria-label=Comments] [data-comment]",
            ),
          ]
            .find((row) => row.textContent.includes(text))!
            .scrollIntoView(),
        );
      await expect.element(screen.getByText("too dark here")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/09a-comments-row-no-picture-${name}-${w}.png` });
      await scrollTo("trim the start");
      await expect.element(screen.getByRole("button", { name: /^Fixed in v15/u })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/09b-comments-row-fixed-${name}-${w}.png` });
      await scrollTo("too small to read");
      await expect.element(screen.getByText("Sent", { exact: true })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/09c-comments-row-sent-${name}-${w}.png` });
      await scrollTo("this laugh");
      await expect.element(screen.getByText("This moment was cut in v16")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/09d-comments-row-cut-${name}-${w}.png` });
      await scrollTo("cut this look-away");
      await expect
        .element(screen.getByRole("button", { name: /^Show the picture of the comment at 0:12/u }))
        .toBeVisible();
      await page.screenshot({ path: `${SHOTS}/09e-comments-row-with-picture-${name}-${w}.png` });
      await screen.getByRole("button", { name: /^Go to comment at 0:12/u }).click();
      await expect
        .element(screen.getByRole("img", { name: /^Marks of the comment/u }))
        .toBeInTheDocument();
      await page.screenshot({ path: `${SHOTS}/10-comment-shown-from-row-${name}-${w}.png` });
      await screen.getByRole("button", { name: "Edit comment at 0:12" }).click();
      await page.screenshot({ path: `${SHOTS}/11-comment-edit-note-${name}-${w}.png` });
      await userEvent.keyboard("{Escape}");
      await screen
        .getByRole("button", { name: /^Show the picture of the comment at 0:12/u })
        .click();
      await expect
        .element(page.getByRole("img", { name: /^The frame of the comment/u }))
        .toBeVisible();
      await dialogSettled();
      await page.screenshot({ path: `${SHOTS}/12-comment-picture-full-size-${name}-${w}.png` });
      await userEvent.keyboard("{Escape}");
      await screen.unmount();

      setComments([view({ frame: 360 })], "The saved comments could not be read.");
      await using damaged = await layout();
      await damaged.getByRole("tab", { name: /^Comments/u }).click();
      await expect.element(damaged.getByText(COMMENTS_DAMAGED_TEXT)).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/13-comments-damaged-file-warning-${name}-${w}.png` });
    });

    it.each(sizes)(
      "marks on light and yellow footage, live and saved (%s, %i)",
      async (name, w, h) => {
        await page.viewport(w, h);
        using _theme = theme(name);
        reset();
        commands.frameStill.mockImplementation(async () => success(lightStill(PORTRAIT)));
        const saved = view({ frame: 0, note: "the logo is cut off" });
        let burned = "";
        commands.create.mockImplementation(
          async ({ input }: { readonly input: { readonly stillPng: string } }) => {
            burned = input.stillPng;
            return success(saved);
          },
        );
        commands.still.mockImplementation(async () => success({ pngBase64: burned }));
        await using screen = await layout();
        await commentButton().click();
        await expect.element(screen.getByTestId("comment-still")).toBeVisible();
        // A box on white and skin, a pen stroke along the yellow, an arrow into the orange.
        await dragOnPicture([0.2, 0.28], [0.8, 0.72]);
        await screen.getByRole("button", { name: PEN, exact: true }).click();
        await dragOnPicture([0.1, 0.12], [0.9, 0.16]);
        await screen.getByRole("button", { name: ARROW, exact: true }).click();
        await dragOnPicture([0.85, 0.72], [0.5, 0.85]);
        await userEvent.keyboard("the logo is cut off");
        await page.screenshot({ path: `${SHOTS}/15-marks-on-light-footage-${name}-${w}.png` });
        await userEvent.keyboard("{Enter}");
        await vi.waitFor(() => expect(burned).not.toBe(""));
        setComments([saved]);
        await screen.rerender(stage());
        await screen
          .getByRole("button", { name: /^Show the picture of the comment at 0:00/u })
          .click();
        await expect
          .element(page.getByRole("img", { name: /^The frame of the comment/u }))
          .toBeVisible();
        await dialogSettled();
        await page.screenshot({ path: `${SHOTS}/16-saved-picture-dark-edge-${name}-${w}.png` });
        await userEvent.keyboard("{Escape}");
      },
    );

    it.each(sizes)("two comments on one frame (%s, %i)", async (name, w, h) => {
      await page.viewport(w, h);
      using _theme = theme(name);
      reset();
      setComments([
        view({ frame: 300, note: "make this brighter" }),
        view({ frame: 300, note: "and crop the left edge" }),
        view({ frame: 600, note: "caption too small", state: "sent" }),
      ]);
      await using screen = await layout();
      const pins = screen.getByRole("group", { name: "Comments on the timeline" });
      await pins.getByRole("button", { name: "Comment at 0:10: make this brighter" }).hover();
      await expect.element(page.getByText("2 comments at 0:10")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/17-two-comments-one-frame-${name}-${w}.png` });
    });

    it.each(sizes)(
      "a saved comment beside the folded speech notice (%s, %i)",
      async (name, w, h) => {
        await page.viewport(w, h);
        using _theme = theme(name);
        reset();
        state.speech = {
          profiles: {
            default: { sizeBytes: 3_744_329_895, downloadedBytes: 0, ready: false },
            light: { sizeBytes: 2_287_244_626, downloadedBytes: 0, ready: false },
          },
          recommended: "default",
          consent: "unasked",
          loadedProfile: null,
        } as TranscribeModelsStatus;
        useSpeechModelRequests.getState().request(EnvironmentId.make("env-1"));
        const saved = view({
          frame: 0,
          note: "make this brighter",
          annotation: [{ _tag: "box", x: 0.3, y: 0.25, w: 0.4, h: 0.45 }],
        });
        commands.create.mockResolvedValueOnce(success(saved));
        await using screen = await layout();
        await page.screenshot({ path: `${SHOTS}/18a-speech-notice-${name}-${w}.png` });
        await pressC();
        await expect.element(screen.getByTestId("comment-still")).toBeVisible();
        await dragOnPicture([0.3, 0.25], [0.7, 0.7]);
        await userEvent.keyboard("make this brighter{Enter}");
        await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
        setComments([saved]);
        await screen.rerender(stage());
        await expect.element(screen.getByText("make this brighter")).toBeVisible();
        await expect.poll(() => document.activeElement).toBe(player());
        await page.screenshot({
          path: `${SHOTS}/18b-saved-comment-notice-folded-${name}-${w}.png`,
        });
        const folded = screen.getByRole("button", { name: SPEECH_MODEL_FOLDED });
        if (folded.query() !== null) {
          await folded.hover();
          await expect.element(page.getByText(SPEECH_MODEL_FOLDED)).toBeVisible();
          await page.screenshot({ path: `${SHOTS}/18c-folded-notice-tooltip-${name}-${w}.png` });
        }
      },
    );

    it.each(sizes)("Comment off while an older version plays (%s, %i)", async (name, w, h) => {
      await page.viewport(w, h);
      using _theme = theme(name);
      reset();
      several();
      const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
      useEditPlayerStore
        .getState()
        .setSource(projectKey, { kind: "version", n: 3, document: ready.snapshot.document });
      try {
        await using _screen = await layout();
        await commentButton().hover();
        await expect.element(page.getByText(COMMENT_OFF_TEXT, { exact: true })).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/14-comment-off-on-old-version-${name}-${w}.png` });
      } finally {
        useEditPlayerStore.getState().setSource(projectKey, { kind: "edit" });
      }
    });
  });
});

// S7V-084
describe("Comment tags in the chat box", () => {
  const draftOf = (thread: ScopedThreadRef) =>
    useComposerDraftStore.getState().getComposerDraft(thread);
  const taggedIn = (thread: ScopedThreadRef) => [
    ...commentIdsInChat(draftOf(thread)?.extraContexts),
  ];
  const stateOf = (entry: CommentView) => mainOf(entry)?.getAttribute("aria-label") ?? "";

  it("tags a saved comment in its chat's box and leaves the keys in the Editor", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout(threadA);
    await act(() => requestPlayerSeek(projectKey, 90));
    await pressC();
    await expect.element(note()).toHaveFocus();
    await userEvent.keyboard("cut this look-away{Enter}");
    await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
    const saved = (await commands.create.mock.results[0]!.value).value as CommentView;
    await vi.waitFor(() => expect(taggedIn(threadA)).toEqual([saved.comment.id]));
    expect(draftOf(threadA)?.prompt).toBe(
      `[0:03 cut this look-away](t3-context://v1/video-comment/video-comment_${saved.comment.id}) `,
    );
    // The other chat's box is untouched, and the keys are the player's: C comments again.
    expect(draftOf(threadB)).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(player()));
    const seen: Array<readonly [string, boolean]> = [];
    const listen = (event: KeyboardEvent) =>
      seen.push([event.key, shouldTypeToFocusComposer(event)]);
    window.addEventListener("keydown", listen, true);
    try {
      await userEvent.keyboard("c");
      await expect.element(note()).toHaveFocus();
      await userEvent.keyboard("{Escape}");
    } finally {
      window.removeEventListener("keydown", listen, true);
    }
    expect(seen[0]).toEqual(["c", false]);

    setComments([saved]);
    await screen.rerender(stage(threadA));
    await vi.waitFor(() => expect(stateOf(saved)).toContain("In your message"));
  });

  it("takes a tag out from its row, says Not sent, and adds it back", async () => {
    reset();
    const first = view({ frame: 90, note: "cut this look-away" });
    const second = view({ frame: 360, note: "too loud here" });
    setComments([first, second]);
    for (const entry of [first, second]) {
      useComposerDraftStore
        .getState()
        .addExtraContexts(threadA, [videoCommentRecord(projectId, entry)!]);
    }
    await using screen = await layout(threadA);
    await screen.getByRole("tab", { name: "Comments, 2 waiting" }).click();
    expect(stateOf(first)).toContain("In your message");
    expect(
      screen.getByRole("button", { name: "Add the comment at 0:03 to chat" }).query(),
    ).toBeNull();

    await screen.getByRole("button", { name: "Take the comment at 0:03 out of chat" }).click();
    await vi.waitFor(() => expect(taggedIn(threadA)).toEqual([second.comment.id]));
    await vi.waitFor(() => expect(stateOf(first)).toContain("Not sent"));
    // The pressed button is gone; its row keeps focus, so C is still the Editor's.
    expect(document.activeElement).toBe(mainOf(first));
    expect(draftOf(threadA)?.prompt).not.toContain(first.comment.id);

    const add = screen.getByRole("button", { name: "Add the comment at 0:03 to chat" });
    await add.hover();
    await expect.element(page.getByText("Add the comment at 0:03 to chat")).toBeVisible();
    await add.click();
    await vi.waitFor(() =>
      expect(taggedIn(threadA)).toEqual([second.comment.id, first.comment.id]),
    );
    await vi.waitFor(() => expect(stateOf(first)).toContain("In your message"));
    expect(document.activeElement).toBe(mainOf(first));
    // Comments are not the edit: nothing here asked the store to change one.
    for (const command of [commands.update, commands.remove, commands.dismiss]) {
      expect(command).not.toHaveBeenCalled();
    }
  });

  it("removes the tag of a comment whose moment is cut and says so; a new note shows on its tag", async () => {
    reset();
    const kept = view({ frame: 90, note: "cut this look-away" });
    const gone = view({ frame: 360, note: "trim the ending" });
    setComments([kept, gone]);
    for (const entry of [kept, gone]) {
      useComposerDraftStore
        .getState()
        .addExtraContexts(threadA, [videoCommentRecord(projectId, entry)!]);
    }
    await using screen = await layout(threadA);
    expect(toasts.add).not.toHaveBeenCalled();

    setComments([
      { ...kept, comment: { ...kept.comment, note: "cut the whole look-away" } },
      { ...gone, place: { cut: true, cutInVersion: 16 } },
    ]);
    await screen.rerender(stage(threadA));
    await vi.waitFor(() => expect(taggedIn(threadA)).toEqual([kept.comment.id]));
    expect(toasts.add).toHaveBeenCalledTimes(1);
    expect(toasts.add.mock.calls[0]![0]).toMatchObject({
      title: "A comment's moment was cut",
      description: "It was taken out of your message. It stays in the Comments tab.",
    });
    expect(draftOf(threadA)?.prompt).toBe(
      `[0:03 cut the whole look-away](t3-context://v1/video-comment/video-comment_${kept.comment.id})`,
    );
    // A cut comment is not offered to the chat until its moment plays again.
    await screen.getByRole("tab", { name: "Comments, 1 waiting" }).click();
    expect(screen.getByRole("button", { name: /Add the cut comment/ }).query()).toBeNull();
  });

  it("shows a comment in a queued message as waiting, without Add to chat or Edit", async () => {
    reset();
    const waiting = view({ frame: 90, note: "cut this look-away" });
    const free = view({ frame: 360, note: "too loud here" });
    setComments([waiting, free]);
    const record = videoCommentRecord(projectId, waiting)!;
    state.thread = {
      projection: {
        runs: [{ status: "queued", userMessageId: "message-queued" }],
        messages: [
          {
            id: "message-queued",
            text: `and this [${record.label}](t3-context://v1/video-comment/${record.contextId})`,
            context: { version: 1, records: [record] },
          },
        ],
      },
    };
    await using screen = await layout(threadA);
    await screen.getByRole("tab", { name: "Comments, 2 waiting" }).click();
    expect(stateOf(waiting)).toContain("Waiting to send");
    expect(
      screen.getByRole("button", { name: "Add the comment at 0:03 to chat" }).query(),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Edit comment at 0:03" }).query()).toBeNull();
    expect(stateOf(free)).toContain("Not sent");
    expect(
      screen.getByRole("button", { name: "Add the comment at 0:12 to chat" }).query(),
    ).not.toBeNull();
  });

  it("has no chat to tag in when the Editor stands alone", async () => {
    reset();
    const only = view({ frame: 90 });
    setComments([only]);
    await using screen = await layout();
    await screen.getByRole("tab", { name: "Comments, 1 waiting" }).click();
    expect(stateOf(only)).toContain("Not sent");
    expect(screen.getByRole("button", { name: /to chat$/ }).query()).toBeNull();
  });

  it("shows a tag's picture and whole note on hover and on focus, and goes to the comment on a press", async () => {
    reset();
    const entry = view({
      frame: 372,
      note: "cut this look-away, it runs far too long for the hook",
    });
    const record = videoCommentRecord(projectId, entry)!;
    const show = vi.fn();
    useCommentCommand.setState({ show });
    await using screen = await render(
      <ComposerContextActionsContext
        value={{
          environmentId,
          expandImage: () => {},
          expandVideo: () => {},
          openFile: () => {},
          openMention: () => {},
          openPullRequest: () => {},
        }}
      >
        <div className="p-40">
          <VideoCommentChip record={record} />
        </div>
      </ComposerContextActionsContext>,
      { router: false },
    );
    const chip = screen.getByRole("button", { name: /^Comment at 0:12: cut this look-away/ });
    expect(chip.element().textContent).toBe("0:12 cut this look-away, it runs far too lon…");
    await chip.hover();
    await expect.element(page.getByTestId("video-comment-card")).toBeVisible();
    // The whole note, and the picture read from the comment store by the comment's id.
    await expect.element(page.getByText(entry.comment.note, { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("img", { name: "The frame at 0:12, with the marks" }))
      .toBeVisible();
    expect(commands.still).toHaveBeenCalledWith({
      environmentId,
      input: { projectId, commentId: entry.comment.id },
    });
    await chip.click();
    expect(show).toHaveBeenCalledWith(projectId, entry.comment.id);
    useCommentCommand.setState({ show: null });
  });

  it("says how a tag leaves the chat box, leaves it on Backspace or Delete, and is no Tab stop", async () => {
    reset();
    const entry = view({ frame: 372, note: "cut this look-away" });
    const record = videoCommentRecord(projectId, entry)!;
    const removeExtraContext = vi.fn();
    useCommentCommand.setState({ show: vi.fn() });
    await using screen = await render(
      <ComposerContextActionsContext
        value={{
          environmentId,
          expandImage: () => {},
          expandVideo: () => {},
          openFile: () => {},
          openMention: () => {},
          openPullRequest: () => {},
          removeExtraContext,
        }}
      >
        <div className="p-40">
          <button type="button">before</button>
          <VideoCommentChip record={record} />
          <button type="button">after</button>
        </div>
      </ComposerContextActionsContext>,
      { router: false },
    );
    const chip = screen.getByRole("button", { name: /^Comment at 0:12: cut this look-away/ });
    // Tab passes it by: a dozen tags must not be a dozen stops between the text and the buttons.
    await screen.getByRole("button", { name: "before" }).click();
    await userEvent.keyboard("{Tab}");
    await expect.element(screen.getByRole("button", { name: "after" })).toHaveFocus();

    await chip.hover();
    await expect
      .element(page.getByText("Backspace takes it out of this message", { exact: true }))
      .toBeVisible();

    (chip.element() as HTMLElement).focus();
    await userEvent.keyboard("{Backspace}");
    expect(removeExtraContext).toHaveBeenCalledExactlyOnceWith(record.contextId);
    await userEvent.keyboard("{Delete}");
    expect(removeExtraContext).toHaveBeenCalledTimes(2);
    await userEvent.keyboard("x");
    expect(removeExtraContext).toHaveBeenCalledTimes(2);
    useCommentCommand.setState({ show: null });
  });

  it.each([
    [
      "left out for room",
      { stillLeftOut: true },
      "This message went without the picture. The assistant can ask for it while it works on this comment.",
    ],
    [
      "taken out by the creator",
      { stillLeftOut: true, stillRemoved: true },
      "You took this picture out of the message, so the assistant does not get it.",
    ],
  ] as const)(
    "says on a sent tag's card what the assistant has of a picture %s",
    async (_case, flags, words) => {
      reset();
      const entry = view({ frame: 372, note: "cut this look-away" });
      const sentRecord = { ...videoCommentRecord(projectId, entry)!, ...flags };
      const removeExtraContext = vi.fn();
      await using screen = await render(
        <ComposerContextActionsContext
          value={{
            environmentId,
            expandImage: () => {},
            expandVideo: () => {},
            openFile: () => {},
            openMention: () => {},
            openPullRequest: () => {},
            removeExtraContext,
          }}
        >
          <div className="p-40">
            <VideoCommentChip
              record={sentRecord}
              sent={{ environmentId, copyMarkdown: "", pictureUrl: null }}
            />
          </div>
        </ComposerContextActionsContext>,
        { router: false },
      );
      const chip = screen.getByText("0:12 cut this look-away", { exact: true });
      await chip.hover();
      // The card still shows the stored picture; the line says what the assistant has of it.
      await expect
        .element(page.getByRole("img", { name: "The frame at 0:12, with the marks" }))
        .toBeVisible();
      await expect.element(page.getByText(words, { exact: true })).toBeVisible();
      // A sent tag is not taken out of anything.
      expect(page.getByText("Backspace takes it out of this message").query()).toBeNull();
      const tag = screen.container.querySelector<HTMLElement>("[data-video-comment]")!;
      expect(tag.tabIndex).toBe(0);
      tag.focus();
      await userEvent.keyboard("{Backspace}");
      expect(removeExtraContext).not.toHaveBeenCalled();
    },
  );
});

// S7V-085: what the assistant's resolve shows in the tab, and the way back.
describe("comments the assistant resolved", () => {
  const SHOTS_085 = "../../../../../test-results/S7V-085";
  const REPLY = [
    "0:05 Trimmed 2 s off the start.",
    "0:12 Fixed the caption: it now says “their names”.",
    "0:20 I can't make the picture brighter yet, so that comment is still open.",
    "Say undo to take the changes back.",
  ];
  const fixed = () =>
    view({
      frame: 150,
      note: "trim the start",
      state: "resolved",
      fixed: { version: 15, note: "Trimmed 2 s off the start" },
    });
  const answered = () =>
    view({
      frame: 360,
      note: "is this take OK?",
      state: "resolved",
      fixed: { note: "Yes: the look-away is short and reads as natural" },
    });
  const fixedShort = () =>
    view({
      frame: 360,
      note: "the caption is wrong",
      state: "resolved",
      fixed: { version: 15, note: "Fixed the caption" },
    });
  const rowOf = (entry: CommentView) => page.elementLocator(commentRow(entry));
  /** The app's own colours for the theme, which the running app sets from its theme files. */
  const brandTheme = (name: "dark" | "light") => {
    applyThemePalette("system", name);
    document.documentElement.classList.toggle("dark", name === "dark");
    return {
      [Symbol.dispose]: () => {
        applyThemePalette("system", "light");
        document.documentElement.classList.remove("dark");
      },
    };
  };

  it("shows Fixed in vN only with a version from the reply, else Resolved, and reopens", async () => {
    await page.viewport(1440, 900);
    reset();
    const inVersion = fixed();
    const noVersion = answered();
    const byHand = view({
      frame: 600,
      note: "done by hand",
      state: "resolved",
      fixed: { note: "" },
    });
    setComments([inVersion, noVersion, byHand]);
    commands.reopen.mockResolvedValue(success(inVersion));
    await using screen = await layout();
    await screen.getByRole("tab", { name: /^Comments/u }).click();

    // The state is on the badge, once; the line under the note is the assistant's note alone.
    const badge = rowOf(inVersion).getByRole("button", {
      name: "Fixed in v15. Show v15 in Versions",
    });
    await expect.element(badge).toBeVisible();
    await expect.element(badge).toHaveTextContent("Fixed in v15");
    await expect
      .element(rowOf(inVersion).getByText("Trimmed 2 s off the start", { exact: true }))
      .toBeVisible();
    expect(commentRow(inVersion).querySelector("[data-comment-status]")?.textContent).toBe(
      "Trimmed 2 s off the start",
    );
    expect(mainOf(inVersion)?.getAttribute("aria-label")).toBe(
      "Go to comment at 0:05: trim the start. Fixed in v15. Trimmed 2 s off the start",
    );
    await expect
      .element(
        rowOf(noVersion).getByText("Yes: the look-away is short and reads as natural", {
          exact: true,
        }),
      )
      .toBeVisible();
    await expect.element(rowOf(noVersion).getByText("Resolved", { exact: true })).toBeVisible();
    expect(commentRow(noVersion).textContent).not.toContain("Fixed");
    // A comment with no version from a reply has no way to one.
    expect(
      rowOf(noVersion)
        .getByRole("button", { name: /Versions/u })
        .query(),
    ).toBeNull();
    // No note and no version: the badge alone says it.
    await expect.element(rowOf(byHand).getByText("Resolved", { exact: true })).toBeVisible();
    expect(commentRow(byHand).querySelector("[data-comment-status]")).toBeNull();

    await rowOf(noVersion).getByRole("button", { name: "Reopen comment at 0:12" }).click();
    expect(commands.reopen).toHaveBeenCalledWith({
      environmentId,
      input: { projectId, commentId: noVersion.comment.id },
    });

    // The badge leads to the version: the Versions tab opens and takes focus.
    await badge.hover();
    await expect.element(page.getByText("Show v15 in Versions", { exact: true })).toBeVisible();
    await badge.click();
    const versions = screen.getByRole("tab", { name: "Versions" });
    await expect.element(versions).toHaveAttribute("aria-selected", "true");
    await expect.element(versions).toHaveFocus();
  });

  it("shows a long note whole in a tooltip, on hover and on keyboard focus, only when it is cut", async () => {
    await page.viewport(1180, 760);
    reset();
    const LONG =
      "Trimmed 2 s off the start and fixed the caption so that it now reads their names, then moved the ding one second later so it lands on the cut";
    const long = view({
      frame: 150,
      note: "trim the start",
      state: "resolved",
      fixed: { version: 15, note: LONG },
    });
    const short = fixedShort();
    setComments([long, short]);
    await using screen = await layout();
    await screen.getByRole("tab", { name: /^Comments/u }).click();
    const tip = () =>
      [...document.querySelectorAll<HTMLElement>("[data-slot=tooltip-popup]")].find(
        (popup) => popup.textContent === LONG,
      );
    const status = commentRow(long).querySelector<HTMLElement>("[data-comment-status]")!;
    // The row itself cuts the line.
    expect(status.scrollHeight).toBeGreaterThan(status.clientHeight);

    await page.elementLocator(mainOf(long)!).hover();
    await expect.poll(() => tip()?.isConnected).toBe(true);
    await page.getByRole("tab", { name: /^Comments/u }).hover();
    await expect.poll(tip).toBeUndefined();
    // Keyboard: the row is the list's Tab stop.
    await act(() => mainOf(short)!.focus());
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(mainOf(long));
    await expect.poll(() => tip()?.isConnected).toBe(true);
    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(tip).toBeUndefined();

    // A note the row shows whole has no tooltip.
    await page.elementLocator(mainOf(short)!).hover();
    await act(() => mainOf(short)!.focus());
    expect(
      [...document.querySelectorAll("[data-slot=tooltip-popup]")].filter((popup) =>
        popup.textContent.includes("Fixed the caption"),
      ),
    ).toEqual([]);
  });

  describe("screenshots", () => {
    const sizes = [
      ["dark", 1440, 900],
      ["light", 1440, 900],
      ["dark", 1180, 760],
      ["light", 1180, 760],
    ] as const;

    it.each(sizes)("fixed, resolved, reopened and left open (%s, %i)", async (name, w, h) => {
      await page.viewport(w, h);
      using _theme = brandTheme(name);
      reset();
      const inVersion = fixed();
      const noVersion = answered();
      const open = view({ frame: 600, note: "make this part brighter", state: "sent" });
      setComments([inVersion, noVersion, open]);
      // The chat column's stand-in carries the reply's words; the real chat is not rendered here.
      await using screen = await render(
        <div className="relative h-screen w-screen">
          {stage()}
          <div className="pointer-events-none absolute top-16 left-[271px] w-[30%] space-y-2 rounded-md border bg-card p-3 text-sm text-card-foreground">
            <p className="text-xs text-muted-foreground">Assistant reply (stand-in)</p>
            {REPLY.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </div>,
        { router: false },
      );
      await screen.getByRole("tab", { name: /^Comments/u }).click();
      const scrollTo = (entry: CommentView) => act(() => commentRow(entry).scrollIntoView());

      await scrollTo(inVersion);
      await expect.element(screen.getByRole("button", { name: /^Fixed in v15/u })).toBeVisible();
      await page.screenshot({ path: `${SHOTS_085}/02-row-fixed-in-version-${name}-${w}.png` });
      await scrollTo(noVersion);
      await expect.element(screen.getByText(/^Yes: the look-away/u)).toBeVisible();
      await page.screenshot({ path: `${SHOTS_085}/03-row-resolved-${name}-${w}.png` });
      await rowOf(noVersion).getByRole("button", { name: "Reopen comment at 0:12" }).hover();
      await expect.element(page.getByText("Reopen comment at 0:12", { exact: true })).toBeVisible();
      await page.screenshot({ path: `${SHOTS_085}/03b-reopen-tooltip-${name}-${w}.png` });
      await page.getByText("Panel tabs (stand-in)").hover();
      await expect
        .poll(() => page.getByText("Reopen comment at 0:12", { exact: true }).query())
        .toBeNull();
      await scrollTo(open);
      await expect.element(rowOf(open).getByText("Sent", { exact: true })).toBeVisible();
      await page.screenshot({
        path: `${SHOTS_085}/05-unfixable-left-open-with-reason-${name}-${w}.png`,
      });

      // Reopened: the comment is open again and waits to be sent with the next message.
      const { resolution: _resolution, ...reopened } = noVersion.comment;
      setComments([
        inVersion,
        { comment: { ...reopened, state: "open" }, place: noVersion.place },
        open,
      ]);
      await screen.rerender(<div className="relative h-screen w-screen">{stage()}</div>);
      await screen.getByRole("tab", { name: /^Comments/u }).click();
      await scrollTo(noVersion);
      await expect.element(rowOf(noVersion).getByText("Not sent", { exact: true })).toBeVisible();
      await page.screenshot({ path: `${SHOTS_085}/04-row-reopened-${name}-${w}.png` });
    });
  });

  /**
   * S7V-122: Comments, Versions and Media show several whole rows. The timeline folds to its
   * toolbar and ruler while the open list has more rows than show beside its tracks, and the
   * player keeps its share.
   */
  describe("rows for a list (S7V-122)", () => {
    const ROWS_SHOTS = "../../../../../test-results/S7V-122-ux/after";
    const TRACKS_KEY = "editor-timeline-tracks:v1";
    const NOTES = [
      "cut this look-away",
      "this caption is too small",
      "tighten this pause",
      "drop this beat",
      "is this ending OK?",
    ];
    const fiveComments = () => NOTES.map((note, index) => view({ frame: 60 + index * 150, note }));
    const at = (minute: number) => Date.UTC(2026, 11, 10, 10, minute);
    const versionsOf = (count: number): ProjectVersionsState => ({
      _tag: "ready",
      versions: Array.from({ length: count }, (_, index) => {
        const n = count - index;
        return {
          n,
          revision: n + 1,
          at: at(n),
          author: n % 2 === 0 ? ("you" as const) : ("assistant" as const),
          changes: [n === 1 ? "Added captions" : `Removed ${n} s of pauses`],
          current: index === 0,
        };
      }),
    });
    const withClips = (count: number) => {
      state.library = {
        _tag: "ready",
        snapshot: {
          projectId,
          fps: FPS,
          items: Array.from({ length: count }, (_, index) => asset(`clip-${index}`)),
          importing: [],
        },
      };
    };
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const timeline = () => document.querySelector<HTMLElement>("[data-testid=editor-timeline]")!;
    /** The open list's rows wholly inside its tab's room. */
    const wholeRows = (tab: string) => {
      const panel = document.getElementById(`editor-tabpanel-${tab}`)!;
      const room = panel.getBoundingClientRect();
      return [...panel.querySelectorAll("[role=listitem]")].filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.height > 0 && rect.top >= room.top - 0.5 && rect.bottom <= room.bottom + 0.5;
      });
    };
    const tabNamed = { comments: /^Comments/u, versions: "Versions", media: "Media" } as const;
    const open = async (tab: keyof typeof tabNamed) => {
      await page.getByRole("tab", { name: tabNamed[tab] }).click();
      await expect
        .element(page.getByRole("tab", { name: tabNamed[tab] }))
        .toHaveAttribute("aria-selected", "true");
    };
    const fiveOfEach = () => {
      setComments(fiveComments());
      state.versions = versionsOf(5);
      withClips(5);
    };
    /** The app's own colours for the theme, as the running app sets them from its theme files. */
    const appTheme = (name: "dark" | "light") => {
      applyThemePalette("system", name);
      document.documentElement.classList.toggle("dark", name === "dark");
      return {
        [Symbol.dispose]: () => {
          applyThemePalette("system", "light");
          document.documentElement.classList.remove("dark");
        },
      };
    };
    const tracksStorage = () => ({
      [Symbol.dispose]: () => localStorage.removeItem(TRACKS_KEY),
    });

    it.each([
      [1180, 760, 2],
      [1440, 900, 3],
      [1440, 1500, 4],
    ] as const)(
      "shows at least %ix%i's rows of five comments, versions and clips with the timeline folded",
      async (w, h, least) => {
        await page.viewport(w, h);
        using _tracks = tracksStorage();
        reset();
        fiveOfEach();
        await using screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        for (const tab of ["comments", "versions", "media"] as const) {
          await open(tab);
          await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
          await expect.poll(() => wholeRows(tab).length).toBeGreaterThanOrEqual(least);
          for (const name of ["light", "dark"] as const) {
            using _theme = appTheme(name);
            await page.screenshot({ path: `${ROWS_SHOTS}/${tab}-${w}x${h}-${name}.png` });
          }
          // The player keeps its share (UX guide rule 3); nothing overlaps.
          const editor = box("[data-testid=editor-panel]");
          expect(picture().height).toBeGreaterThanOrEqual(0.45 * editor.height - 0.5);
          expect(box("[data-testid=editor-player-area]").bottom).toBeLessThanOrEqual(
            box("[role=tablist]").top + 0.5,
          );
          expect(box("[data-testid=editor-tab-room]").bottom).toBeLessThanOrEqual(
            timeline().getBoundingClientRect().top,
          );
          expect(timeline().getBoundingClientRect().bottom).toBeLessThanOrEqual(editor.bottom);
          // Folded: the ruler with the pins, and the chevron that brings the tracks back.
          const pins = screen.getByRole("group", { name: "Comments on the timeline" });
          expect(pins.getByRole("button").elements()).toHaveLength(5);
          const ruler = box("[data-timeline-ruler]");
          expect(ruler.height).toBeGreaterThan(0);
          expect(ruler.bottom).toBeLessThanOrEqual(timeline().getBoundingClientRect().bottom);
          await expect
            .element(screen.getByRole("button", { name: "Show the timeline's tracks" }))
            .toBeVisible();
        }
      },
    );

    it("folds and unfolds the tracks with the chevron, remembers it, and still seeks on the ruler", async () => {
      await page.viewport(1440, 900);
      using _tracks = tracksStorage();
      reset();
      fiveOfEach();
      const seeks: number[] = [];
      const stop = subscribePlayerSeek(projectKey, (frame) => seeks.push(frame));
      try {
        {
          await using screen = await layout();
          await open("comments");
          await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
          // A press on the folded ruler still seeks.
          const ruler = document.querySelector<HTMLElement>("[data-timeline-ruler]")!;
          const scroller = document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")!;
          const ppf = Number(scroller.dataset.pxPerFrame);
          await userEvent.click(ruler, { position: { x: 12.5 * ppf, y: 10 } });
          expect(seeks.at(-1)).toBe(12);
          const rowsFolded = wholeRows("comments").length;
          const show = screen.getByRole("button", { name: "Show the timeline's tracks" });
          await show.hover();
          await expect
            .element(page.getByText("Show the timeline's tracks", { exact: true }))
            .toBeVisible();
          await show.click();
          await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(150);
          const more = screen.getByRole("button", { name: "Show more rows" });
          await expect.element(more).toBeVisible();
          expect(wholeRows("comments").length).toBeLessThan(rowsFolded);
          expect(localStorage.getItem(TRACKS_KEY)).toBe("true");
        }
        // After a reload the tracks stay; "Show more rows" folds them again.
        {
          await using screen = await layout();
          await open("comments");
          await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(150);
          await screen.getByRole("button", { name: "Show more rows" }).click();
          await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
          expect(localStorage.getItem(TRACKS_KEY)).toBe("false");
        }
      } finally {
        stop();
      }
    });

    it("still folds and unfolds when the browser's storage is unavailable", async () => {
      await page.viewport(1440, 900);
      reset();
      fiveOfEach();
      const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      try {
        await using screen = await layout();
        await open("versions");
        await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
        await screen.getByRole("button", { name: "Show the timeline's tracks" }).click();
        await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(150);
      } finally {
        read.mockRestore();
        write.mockRestore();
      }
    });

    it("fades the room's foot while rows wait below, and its top while rows wait above", async () => {
      await page.viewport(1440, 900);
      using _tracks = tracksStorage();
      reset();
      fiveOfEach();
      const comments = fiveComments();
      setComments(comments);
      await using screen = await layout();
      await open("comments");
      const fade = () => document.querySelector("[data-testid=editor-rows-below]");
      const fadeAbove = () => document.querySelector("[data-testid=editor-rows-above]");
      await expect.poll(fade).not.toBeNull();
      expect(fadeAbove()).toBeNull();
      // It sits on the last whole row's lower edge, over its gutter, not its text.
      const panel = document.getElementById("editor-tabpanel-comments")!.getBoundingClientRect();
      const foot = fade()!.getBoundingClientRect();
      expect(foot.bottom).toBeCloseTo(panel.bottom, 0);
      expect(foot.height).toBeLessThanOrEqual(10);
      await act(() => commentRow(comments.at(-1)!).scrollIntoView({ block: "end" }));
      await expect.poll(fade).toBeNull();
      await expect.poll(fadeAbove).not.toBeNull();
      expect(fadeAbove()!.getBoundingClientRect().top).toBeCloseTo(panel.top, 0);
      // Back up, the foot shows again and the top goes.
      await act(() => commentRow(comments[0]!).scrollIntoView({ block: "start" }));
      await expect.poll(fade).not.toBeNull();
      await expect.poll(fadeAbove).toBeNull();
      // All five show in a tall window: no fade.
      await screen.unmount();
      await page.viewport(1440, 1500);
      await using tall = await layout();
      await tall.getByRole("tab", { name: /^Comments/u }).click();
      await expect.poll(() => wholeRows("comments").length).toBe(5);
      expect(fade()).toBeNull();
    });

    it.each([
      [1440, 900, true],
      [1440, 900, false],
      [1180, 760, true],
      [1180, 760, false],
    ] as const)(
      "lists three clips in Media at %ix%i (desktop app: %s) and scrolls to the third",
      async (w, h, desktop) => {
        await page.viewport(w, h);
        using _tracks = tracksStorage();
        reset();
        withClips(3);
        const pick = vi.fn(async () => [] as string[]);
        if (desktop) {
          window.desktopBridge = { pickMediaFiles: pick } as unknown as NonNullable<
            typeof window.desktopBridge
          >;
        }
        try {
          await using screen = await layout();
          await open("media");
          await expect.poll(() => wholeRows("media").length).toBeGreaterThanOrEqual(1);
          const third = screen.getByRole("listitem", { name: /^clip-2\.mov/u });
          await act(() => third.element().scrollIntoView({ block: "nearest" }));
          await expect.poll(() => wholeRows("media").includes(third.element())).toBe(true);
          // No title or hint line in the tab: Add media is an icon in the tab bar.
          const tabPanel = page.elementLocator(document.getElementById("editor-tabpanel-media")!);
          expect(tabPanel.getByText("Media", { exact: true }).query()).toBeNull();
          expect(tabPanel.getByRole("button", { name: "Add media" }).query()).toBeNull();
          // Beside the tab list, not in it: a tab list owns only tabs.
          const tabList = screen.getByRole("tablist", { name: "Editor views" });
          expect(tabList.getByRole("button", { name: "Add media" }).query()).toBeNull();
          const add = screen
            .getByTestId("editor-tab-bar")
            .getByRole("button", { name: "Add media" });
          await add.hover();
          const tooltip = () => document.querySelector("[data-slot=tooltip-popup]")?.textContent;
          if (desktop) {
            await expect.element(add).not.toHaveAttribute("aria-disabled", "true");
            await expect.poll(tooltip).toBe("Add media");
            await add.click();
            expect(pick).toHaveBeenCalledWith({ multiple: true });
          } else {
            await expect.element(add).toHaveAttribute("aria-disabled", "true");
            await expect.element(add).toHaveAccessibleDescription(BROWSER_ADD_MEDIA_HINT);
            // The tooltip names the action first, then says where files go instead.
            await expect
              .poll(tooltip)
              .toBe("Add media: drop files into the chat, or use the desktop app for large files.");
          }
          // Only the Media tab offers it.
          await open("versions");
          expect(screen.getByRole("button", { name: "Add media" }).query()).toBeNull();
        } finally {
          delete window.desktopBridge;
        }
      },
    );

    it.each([
      [1180, 760],
      [1440, 900],
    ] as const)(
      "fades Media's foot as soon as the tab opens with clips below, at %ix%i",
      async (w, h) => {
        await page.viewport(w, h);
        using _tracks = tracksStorage();
        reset();
        withClips(6);
        await using _screen = await layout();
        await open("media");
        await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
        // No scroll first: the virtual list lays out its rows late, and the fade is there anyway.
        await expect
          .poll(() => document.querySelector("[data-testid=editor-rows-below]"))
          .not.toBeNull();
        await expect.poll(() => wholeRows("media").length).toBeGreaterThanOrEqual(3);
        expect(document.querySelector("[data-testid=editor-rows-above]")).toBeNull();
      },
    );

    it.each([
      [1180, 680, 2],
      [1440, 680, 2],
      // The desktop app's smallest window: the player's share leaves room for one row.
      [840, 620, 1],
    ] as const)(
      "folds the tracks for a list in a short window, %ix%i: whole rows, %i",
      async (w, h, rows) => {
        await page.viewport(w, h);
        using _tracks = tracksStorage();
        reset();
        fiveOfEach();
        await using screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        // Transcript has no rows to fold for: the hint says why, on its own line, legibly.
        await screen.getByRole("tab", { name: "Transcript" }).click();
        const hint = () => document.querySelector<HTMLElement>("[data-testid=editor-tabs-hint]");
        await expect.poll(hint).not.toBeNull();
        expect(hint()!.textContent).toBe("Make the window taller to see Transcript.");
        // At least 20 letters a line: "Comments · 5 waiting" (S7V-123) leaves the hint less room.
        expect(hint()!.getBoundingClientRect().width).toBeGreaterThan(140);
        expect(hint()!.scrollHeight).toBeLessThanOrEqual(hint()!.clientHeight + 1);
        expect(hint()!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
          timeline().getBoundingClientRect().top,
        );
        for (const tab of ["comments", "versions", "media"] as const) {
          await open(tab);
          await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
          await expect.poll(() => wholeRows(tab).length).toBe(rows);
          expect(hint()).toBeNull();
          // The chosen tab shows whole, even where the tab list scrolls sideways.
          const list = box("[role=tablist]");
          await expect
            .poll(() => {
              const chosen = box(`#editor-tab-${tab}`);
              return chosen.left >= list.left - 0.5 && chosen.right <= list.right + 0.5;
            })
            .toBe(true);
          const editor = box("[data-testid=editor-panel]");
          expect(picture().height).toBeGreaterThanOrEqual(0.45 * editor.height - 0.5);
          expect(box("[data-testid=editor-tab-room]").bottom).toBeLessThanOrEqual(
            timeline().getBoundingClientRect().top,
          );
          expect(timeline().getBoundingClientRect().bottom).toBeLessThanOrEqual(editor.bottom);
          await page.screenshot({ path: `${ROWS_SHOTS}/short-${tab}-${w}x${h}.png` });
        }
        // The tracks, when chosen, come back with the hint, which points at the arrow first and
        // reads whole.
        await screen.getByRole("button", { name: "Show the timeline's tracks" }).click();
        await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(56);
        await expect.poll(hint).not.toBeNull();
        await expect.element(screen.getByRole("button", { name: "Show more rows" })).toBeVisible();
        // On its own line it says where the arrow is; beside it, it needn't.
        const ownLine = !document.querySelector("[data-testid=editor-tab-bar]")!.contains(hint());
        expect(hint()!.textContent).toBe(
          `Click the arrow${ownLine ? " beside the tabs" : ""} (Show more rows) to see Media.`,
        );
        expect(hint()!.scrollHeight).toBeLessThanOrEqual(hint()!.clientHeight + 1);
        await page.screenshot({ path: `${ROWS_SHOTS}/short-media-tracks-${w}x${h}.png` });
        // Beside the tabs or on its own line, it reads whole on every list tab.
        for (const tab of ["comments", "versions"] as const) {
          await open(tab);
          await expect.poll(() => hint()?.textContent).toMatch(/^Click the arrow/u);
          const shown = hint()!;
          expect(shown.scrollHeight).toBeLessThanOrEqual(shown.clientHeight + 1);
          expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth + 1);
          await page.screenshot({ path: `${ROWS_SHOTS}/short-${tab}-tracks-${w}x${h}.png` });
        }
      },
    );

    it.each([2, 6])(
      "keeps a wide picture's timeline at its height beside the tracks (16:9, 1440x900, %i versions)",
      async (count) => {
        await page.viewport(1440, 900);
        using _tracks = tracksStorage();
        reset(LANDSCAPE);
        state.versions = versionsOf(count);
        await using screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        await screen.getByRole("tab", { name: "Transcript" }).click();
        await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(150);
        const tracks = timeline().getBoundingClientRect().height;
        // The five tracks show whole (S7V-033).
        expect(tracks).toBeGreaterThanOrEqual(256);
        // A row out of view folds the tracks. The picture already fills the width, so the list
        // gets the rows it has and the timeline keeps the rest: no blank room under the rows.
        await open("versions");
        const showTracks = screen.getByRole("button", { name: "Show the timeline's tracks" });
        await expect.element(showTracks).toBeVisible();
        const rows = Math.min(count, 4);
        await expect.poll(() => wholeRows("versions").length).toBe(rows);
        const room = box("[data-testid=editor-tab-room]");
        expect(room.height - rows * 62).toBeLessThan(62);
        if (count === 2) expect(timeline().getBoundingClientRect().height).toBeGreaterThan(152);
        await page.screenshot({ path: `${ROWS_SHOTS}/wide-versions-${count}-folded-1440x900.png` });
        // The arrow brings the tracks back as tall as they were.
        await showTracks.click();
        await expect.poll(() => timeline().getBoundingClientRect().height).toBe(tracks);
        await expect
          .element(screen.getByRole("separator", { name: "Resize timeline" }))
          .toHaveAttribute("aria-valuenow", String(tracks));
        await page.screenshot({ path: `${ROWS_SHOTS}/wide-versions-${count}-tracks-1440x900.png` });
        await screen.getByRole("button", { name: "Show more rows" }).click();
        await expect.poll(() => wholeRows("versions").length).toBe(rows);
      },
    );

    // S7V-122 re-check 2: a wide picture's fold keeps some tracks in view, so a clip there can be
    // chosen. Once the folded timeline changes height its track may be out of sight: the choice
    // goes, and nothing deletes a clip the creator can't see.
    describe("a clip chosen in a partly folded timeline", () => {
      const toolbarButton = (name: string) =>
        page
          .getByRole("toolbar", { name: "Timeline editing" })
          .getByRole("button", { name, exact: true });
      const chooseClipA = async () => {
        const clip = document.querySelector<HTMLElement>('[data-timeline-item="a"]')!;
        const lane = clip.getBoundingClientRect();
        expect(lane.bottom).toBeLessThanOrEqual(timeline().getBoundingClientRect().bottom);
        await userEvent.click(clip, { position: { x: 40, y: lane.height / 2 } });
        await expect.poll(() => clip.dataset.selected).toBe("true");
        expect(
          toolbarButton("Delete, leave a gap").element().getAttribute("aria-disabled"),
        ).toBeNull();
      };
      const nothingDeletes = async () => {
        await expect
          .poll(
            () => document.querySelector<HTMLElement>('[data-timeline-item="a"]')?.dataset.selected,
          )
          .not.toBe("true");
        await expect
          .element(toolbarButton("Delete, leave a gap"))
          .toHaveAttribute("aria-disabled", "true");
        await expect
          .element(toolbarButton("Delete and close the gap"))
          .toHaveAttribute("aria-disabled", "true");
        document.querySelector<HTMLElement>("[data-testid=timeline-scroller]")?.focus();
        await userEvent.keyboard("{Delete}");
        await userEvent.keyboard("{Shift>}{Delete}{/Shift}");
        await userEvent.keyboard("{Backspace}");
        expect(commands.apply).not.toHaveBeenCalled();
      };

      it("lets go of it when the window gets shorter (16:9, 1440x900 to 1440x760)", async () => {
        await page.viewport(1440, 900);
        using _tracks = tracksStorage();
        reset(LANDSCAPE);
        state.versions = versionsOf(2);
        commands.apply.mockClear();
        await using _screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        await open("versions");
        await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(152);
        await chooseClipA();
        await page.screenshot({ path: `${ROWS_SHOTS}/partial-chosen-1440x900.png` });
        await page.viewport(1440, 760);
        await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
        await nothingDeletes();
        await page.screenshot({ path: `${ROWS_SHOTS}/partial-shorter-1440x760.png` });
      });

      it.each([
        ["media", "two clips are imported"],
        ["versions", "an outside edit adds versions"],
      ] as const)("lets go of it in %s when %s", async (tab, _when) => {
        await page.viewport(1440, 900);
        using _tracks = tracksStorage();
        reset(LANDSCAPE);
        state.versions = versionsOf(2);
        commands.apply.mockClear();
        await using screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        await open(tab);
        await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(152);
        await chooseClipA();
        if (tab === "media") withClips(4);
        else state.versions = versionsOf(6);
        await screen.rerender(stage());
        // The room grows to the four rows (the mocked list itself keeps its first render).
        await expect
          .poll(() => box("[data-testid=editor-tab-room]").height)
          .toBeGreaterThanOrEqual(4 * 62);
        await expect.poll(() => timeline().getBoundingClientRect().height).toBeLessThan(152);
        await nothingDeletes();
        await page.screenshot({ path: `${ROWS_SHOTS}/partial-${tab}-grown-1440x900.png` });
      });
    });

    it("keeps the tracks while the divider makes them taller with a list open (16:9, 1440x1500)", async () => {
      await page.viewport(1440, 1500);
      using _tracks = tracksStorage();
      localStorage.removeItem("editor-timeline-height:v1");
      reset(LANDSCAPE);
      state.versions = versionsOf(5);
      try {
        await using screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        await open("versions");
        // Every version shows beside the tracks: nothing folds yet.
        await expect.poll(() => wholeRows("versions").length).toBe(5);
        const divider = screen.getByRole("separator", { name: "Resize timeline" });
        await expect.element(divider).toBeVisible();
        divider.element().focus();
        let before = Number(divider.element().getAttribute("aria-valuenow"));
        for (let press = 0; press < 5; press++) {
          await userEvent.keyboard("{ArrowUp}");
          await expect
            .poll(() => Number(divider.element().getAttribute("aria-valuenow")))
            .toBeGreaterThan(before);
          before = Number(divider.element().getAttribute("aria-valuenow"));
          expect(timeline().getBoundingClientRect().height).toBe(before);
          expect(document.activeElement).toBe(divider.element());
        }
        // The resize chose the tracks: the arrow offers the rows, and the choice is kept.
        expect(
          screen.getByRole("button", { name: "Show the timeline's tracks" }).query(),
        ).toBeNull();
        expect(localStorage.getItem("editor-timeline-tracks:v1")).toBe("true");
      } finally {
        localStorage.removeItem("editor-timeline-height:v1");
      }
    });

    it("keeps the tracks for one row or none, and in comment mode", async () => {
      await page.viewport(1440, 900);
      using _tracks = tracksStorage();
      reset();
      state.versions = versionsOf(1);
      {
        await using screen = await layout();
        await expect.element(commentButton()).toBeVisible();
        await screen.getByRole("tab", { name: "Transcript" }).click();
        await expect.poll(() => timeline().getBoundingClientRect().height).toBeGreaterThan(150);
        const tracks = timeline().getBoundingClientRect().height;
        for (const tab of ["versions", "comments"] as const) {
          await open(tab);
          expect(timeline().getBoundingClientRect().height).toBe(tracks);
          expect(
            screen.getByRole("button", { name: "Show the timeline's tracks" }).query(),
          ).toBeNull();
          expect(document.querySelector("[data-testid=editor-rows-below]")).toBeNull();
        }
      }
      // Comment mode with five comments: the tabs step aside and the timeline keeps its floor.
      setComments(fiveComments());
      await using screen = await layout();
      await open("comments");
      await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
      await pressC();
      await expect.element(screen.getByTestId("comment-still")).toBeVisible();
      await expect
        .poll(() => timeline().getBoundingClientRect().height)
        .toBeGreaterThanOrEqual(152);
      expect(screen.getByRole("button", { name: "Show the timeline's tracks" }).query()).toBeNull();
      await userEvent.keyboard("{Escape}");
      await expect.poll(() => timeline().getBoundingClientRect().height).toBe(56);
    });
  });
});

/**
 * S7V-123: the Comments tab's rows say what happened to each comment, cut comments' actions name
 * their note, the tab says how many wait, and the Editor keeps its keys.
 */
describe("comment rows, names and keys (S7V-123)", () => {
  const ROW_SHOTS = "../../../../../test-results/S7V-123-ux/after";
  /** The app's own colours for the theme, as the running app sets them from its theme files. */
  const appTheme = (name: "dark" | "light") => {
    applyThemePalette("system", name);
    document.documentElement.classList.toggle("dark", name === "dark");
    return {
      [Symbol.dispose]: () => {
        applyThemePalette("system", "light");
        document.documentElement.classList.remove("dark");
      },
    };
  };
  /** One comment in each state the row can show, in timeline order, the cut ones last. */
  const everyState = () => ({
    fixed: view({
      frame: 30,
      note: "trim the start",
      state: "resolved",
      fixed: { version: 15, note: "Trimmed 2 s off the start" },
      picture: false,
    }),
    notSent: view({ frame: 90, note: "cut this look-away" }),
    inMessage: view({ frame: 150, note: "this caption is too small" }),
    waiting: view({ frame: 210, note: "tighten this pause" }),
    sent: view({ frame: 270, note: "too loud here", state: "sent" }),
    leftOpen: view({
      frame: 330,
      note: "make this part brighter",
      state: "sent",
      leftOpen: "I can't make the picture brighter yet",
    }),
    resolved: view({
      frame: 390,
      note: "is this ending OK?",
      state: "resolved",
      fixed: { note: "Yes: it reads as natural" },
    }),
    dismissed: view({ frame: 450, note: "drop the shaky shot", state: "dismissed" }),
    cut: view({ frame: { cutIn: 16 }, note: "drop this beat" }),
    dismissedCut: view({
      frame: { cutIn: 17 },
      note: "this laugh is too long",
      state: "dismissed",
    }),
  });
  /** Tags one comment in the chat box and queues another, as the chat would. */
  const inChat = (rows: ReturnType<typeof everyState>) => {
    useComposerDraftStore
      .getState()
      .addExtraContexts(threadA, [videoCommentRecord(projectId, rows.inMessage)!]);
    const record = videoCommentRecord(projectId, rows.waiting)!;
    state.thread = {
      projection: {
        runs: [{ status: "queued", userMessageId: "message-queued" }],
        messages: [
          {
            id: "message-queued",
            text: `and this [${record.label}](t3-context://v1/video-comment/${record.contextId})`,
            context: { version: 1, records: [record] },
          },
        ],
      },
    };
  };
  const listScrollerOf = () =>
    document.querySelector<HTMLElement>("#editor-tabpanel-comments [role=list]")!.parentElement!;

  const rowOf = (entry: CommentView) => page.elementLocator(commentRow(entry));
  const badgeOf = (entry: CommentView) =>
    commentRow(entry).querySelector("[data-comment-main] [data-slot=badge]")?.textContent;
  const statusOf = (entry: CommentView) =>
    commentRow(entry).querySelector("[data-comment-status]")?.textContent ?? null;
  const namesIn = (entry: CommentView) =>
    [...commentRow(entry).querySelectorAll("button")].map((button) =>
      button.getAttribute("aria-label"),
    );

  it("should say what happened to each comment, and name a cut comment by its note", async () => {
    await page.viewport(1440, 900);
    reset();
    const rows = everyState();
    const long = view({
      frame: "cut",
      note: "the whole second half of this ending drags on",
      state: "dismissed",
    });
    setComments([...Object.values(rows), long]);
    inChat(rows);
    await using screen = await layout(threadA);
    // Open or sent on a moment that still plays: Not sent, In your message, Waiting, Sent, Left open.
    await screen.getByRole("tab", { name: "Comments, 5 waiting" }).click();
    await expect.element(screen.getByText("Comments · 5 waiting", { exact: true })).toBeVisible();

    expect(badgeOf(rows.leftOpen)).toBe("Left open");
    expect(statusOf(rows.leftOpen)).toBe("I can't make the picture brighter yet");
    expect(mainOf(rows.leftOpen)!.getAttribute("aria-label")).toBe(
      "Go to comment at 0:11: make this part brighter. Left open. I can't make the picture brighter yet",
    );
    // Left open, it can be reopened to change the note and send it again; a plain sent one can't.
    expect(namesIn(rows.leftOpen).slice(1)).toEqual([
      "Reopen comment at 0:11",
      "Dismiss comment at 0:11",
      "Delete comment at 0:11",
    ]);
    expect(badgeOf(rows.sent)).toBe("Sent");
    expect(statusOf(rows.sent)).toBeNull();
    expect(namesIn(rows.sent).slice(1)).toEqual([
      "Dismiss comment at 0:09",
      "Delete comment at 0:09",
    ]);
    commands.reopen.mockResolvedValue(success(withState(rows.leftOpen, "open")));
    await rowOf(rows.leftOpen).getByRole("button", { name: "Reopen comment at 0:11" }).click();
    expect(commands.reopen).toHaveBeenCalledWith({
      environmentId,
      input: { projectId, commentId: rows.leftOpen.comment.id },
    });

    // A cut comment put aside says so, and still says its moment was cut (A16).
    expect(badgeOf(rows.cut)).toBe("Cut");
    expect(badgeOf(rows.dismissedCut)).toBe("Dismissed");
    expect(statusOf(rows.dismissedCut)).toBe("This moment was cut in v17");
    expect(mainOf(rows.dismissedCut)!.getAttribute("aria-label")).toBe(
      "Cut comment: this laugh is too long. Dismissed. This moment was cut in v17",
    );
    expect(badgeOf(rows.dismissed)).toBe("Dismissed");

    // Two cut rows' actions name each one's note, cut to 30 letters (A15).
    expect(namesIn(rows.cut)).toEqual([
      "Cut comment: drop this beat. This moment was cut in v16",
      "Edit cut comment “drop this beat”",
      "Dismiss cut comment “drop this beat”",
      "Delete cut comment “drop this beat”",
    ]);
    await act(() => commentRow(rows.cut).scrollIntoView());
    await expect
      .element(
        rowOf(rows.cut).getByRole("button", {
          name: "Show the picture of the cut comment “drop this beat” full size",
        }),
      )
      .toBeVisible();
    expect(namesIn(rows.dismissedCut).slice(-2)).toEqual([
      "Reopen cut comment “this laugh is too long”",
      "Delete cut comment “this laugh is too long”",
    ]);
    expect(namesIn(long).slice(-2)).toEqual([
      "Reopen cut comment “the whole second half of this…”",
      "Delete cut comment “the whole second half of this…”",
    ]);
    const bin = rowOf(rows.cut).getByRole("button", {
      name: "Delete cut comment “drop this beat”",
    });
    await bin.hover();
    await expect
      .element(page.getByText("Delete cut comment “drop this beat”", { exact: true }))
      .toBeVisible();

    // Reopened, a dismissed cut comment is a cut comment again.
    setComments([withState(rows.dismissedCut, "open")]);
    await screen.rerender(stage(threadA));
    await vi.waitFor(() => expect(badgeOf(rows.dismissedCut)).toBe("Cut"));
    expect(statusOf(rows.dismissedCut)).toBe("This moment was cut in v17");
    // A cut comment does not count: the tab has no number.
    await expect
      .element(screen.getByRole("tab", { name: "Comments", exact: true }))
      .toHaveTextContent("Comments");
  });

  it("should show the comment when its row's bottom edge is pressed, and clear its ring", async () => {
    await page.viewport(1440, 900);
    reset();
    const first = view({ frame: 90, note: "one line", state: "sent", picture: false });
    const second = view({ frame: 360, note: "another line", picture: false });
    setComments([first, second]);
    await using screen = await layout();
    await screen.getByRole("tab", { name: /^Comments/u }).click();
    await expect.element(rowOf(second)).toBeVisible();
    // 2 px above the row's bottom edge, under the one line of text (A8).
    const row = commentRow(second).getBoundingClientRect();
    const main = mainOf(second)!.getBoundingClientRect();
    expect(main.bottom).toBeCloseTo(row.bottom, 0);
    await rowOf(second).click({ position: { x: main.left - row.left + 20, y: row.height - 2 } });
    await expect
      .element(page.elementLocator(mainOf(second)!))
      .toHaveAttribute("aria-current", "true");

    // The ring is 2 px inside the button; its text starts 4 px in, so 2 px clear (A9).
    await act(() => {
      listScrollerOf().scrollTop = 0;
    });
    await userEvent.keyboard("{Shift}");
    await act(() => mainOf(first)!.focus());
    const button = mainOf(first)!;
    expect(button.matches(":focus-visible")).toBe(true);
    const outer = button.getBoundingClientRect();
    const text = button.firstElementChild!.getBoundingClientRect();
    expect(text.top - outer.top).toBeGreaterThanOrEqual(4);
    expect(text.left - outer.left).toBeGreaterThanOrEqual(4);
    expect(getComputedStyle(button).boxShadow).toContain("inset");
    // The first row's ring shows whole: the button lies wholly inside the list's view.
    const view_ = listScrollerOf().getBoundingClientRect();
    expect(outer.top).toBeGreaterThanOrEqual(view_.top + 2);
    expect(outer.bottom).toBeLessThanOrEqual(view_.bottom);
  });

  it("should fit the tab's label whole beside the arrow at 1180x760 and in the narrowest panel, up to 99+", async () => {
    await page.viewport(1180, 760);
    reset();
    // The default panel says "waiting"; the narrowest (359 px, the panel's least width) drops the
    // word so the Media tab stays in sight. The tab's name keeps it either way.
    for (const [panelPx, count, text] of [
      [undefined, 5, "Comments · 5 waiting"],
      [undefined, 120, "Comments · 99+ waiting"],
      [359, 4, "Comments · 4"],
      [359, 120, "Comments · 99+"],
    ] as const) {
      setComments(Array.from({ length: count }, (_, index) => view({ frame: index * 5 })));
      await using screen = await render(stage(undefined, panelPx), { router: false });
      const tab = screen.getByRole("tab", {
        name: count > 99 ? "Comments, 99+ waiting" : `Comments, ${count} waiting`,
      });
      await tab.click();
      await expect
        .element(screen.getByRole("button", { name: "Show the timeline's tracks" }))
        .toBeVisible();
      await expect.poll(() => (tab.element() as HTMLElement).innerText).toBe(text);
      const list = document.querySelector<HTMLElement>("[role=tablist]")!;
      expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
      const box = list.getBoundingClientRect();
      for (const each of list.querySelectorAll<HTMLElement>("[role=tab]")) {
        expect(each.scrollWidth).toBeLessThanOrEqual(each.clientWidth);
        expect(each.getBoundingClientRect().right).toBeLessThanOrEqual(box.right + 0.5);
      }
    }
    // Between the two, every width settles on one form with no tab pushed out of sight. The choice
    // is measured as if "waiting" showed, so showing or hiding it can't change the answer.
    setComments(Array.from({ length: 120 }, (_, index) => view({ frame: index * 5 })));
    for (let panelPx = 359; panelPx <= 479; panelPx += 8) {
      await using screen = await render(stage(undefined, panelPx), { router: false });
      await screen.getByRole("tab", { name: "Comments, 99+ waiting" }).click();
      const list = document.querySelector<HTMLElement>("[role=tablist]")!;
      await expect
        .poll(() => list.scrollWidth - list.clientWidth, { message: `${panelPx} px` })
        .toBeLessThanOrEqual(0);
    }
  });

  it.each([
    ["the clock-driven player", false],
    ["the single-clip player", true],
  ] as const)("should open comment mode with C after a scrub-bar seek (%s)", async (_, single) => {
    await page.viewport(1440, 900);
    reset();
    if (single) {
      const ready = state.edit as Extract<ProjectEditState, { _tag: "ready" }>;
      const [track] = ready.snapshot.document.tracks;
      state.edit = {
        ...ready,
        snapshot: {
          ...ready.snapshot,
          document: {
            ...ready.snapshot.document,
            tracks: [
              { ...track!, items: [track!.items[0]!] },
            ] as typeof ready.snapshot.document.tracks,
          },
        },
      };
    }
    await using screen = await layout();
    const slider = screen.getByRole("slider", { name: "Position in the edit" });
    await slider.click();
    await expect.element(slider).toHaveFocus();
    const seen: Array<readonly [string, boolean]> = [];
    const listen = (event: KeyboardEvent) =>
      seen.push([event.key, shouldTypeToFocusComposer(event)]);
    window.addEventListener("keydown", listen, true);
    try {
      await userEvent.keyboard("c");
    } finally {
      window.removeEventListener("keydown", listen, true);
    }
    await expect.element(note()).toHaveFocus();
    expect(seen).toEqual([["c", false]]);
  });

  it("should take the keys back when the panel's tab hands them over", async () => {
    await page.viewport(1440, 900);
    reset();
    const first = view({ frame: 90, note: "cut this look-away", picture: false });
    setComments([first]);
    await using screen = await layout();
    const panel = document.querySelector<HTMLElement>("[data-testid=editor-panel]")!;
    const handBack = () =>
      act(() => !panel.dispatchEvent(new Event(EDITOR_KEYS_FOCUS_EVENT, { cancelable: true })));
    // Nothing had the keys here yet: the timeline takes them, so S would split.
    expect(await handBack()).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId("timeline-scroller").element());
    // What had them last gets them back: a comment's row.
    await screen.getByRole("tab", { name: /^Comments/u }).click();
    await act(() => mainOf(first)!.focus());
    await act(() => (document.activeElement as HTMLElement).blur());
    expect(await handBack()).toBe(true);
    expect(document.activeElement).toBe(mainOf(first));
    // While a comment is written, the note.
    await userEvent.keyboard("c");
    await expect.element(note()).toHaveFocus();
    await act(() => (document.activeElement as HTMLElement).blur());
    expect(await handBack()).toBe(true);
    await expect.element(note()).toHaveFocus();
    await userEvent.keyboard("x{Escape}");
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
  });

  // A13: what can be checked without VoiceOver itself (the hand run is in the ticket's results).
  it("should give the review flow's controls the names, roles and order a screen reader reads", async () => {
    await page.viewport(1440, 900);
    reset();
    const rows = everyState();
    setComments(Object.values(rows));
    await using screen = await layout(threadA);
    const nameOf = (element: Element) =>
      (
        element.getAttribute("aria-label") ??
        (element instanceof HTMLTextAreaElement ? element.labels?.[0]?.textContent : null) ??
        element.textContent ??
        ""
      ).trim();
    const unnamed = (root: Element) =>
      [...root.querySelectorAll("button, [role=button], textarea, input")].filter(
        (element) => nameOf(element) === "" && element.getAttribute("aria-labelledby") === null,
      );

    // The pins: one named group, a named button for each comment that still plays.
    const pins = document.querySelector("[role=group][aria-label='Comments on the timeline']")!;
    expect(unnamed(pins)).toEqual([]);
    expect([...pins.querySelectorAll("button")].map(nameOf)).toContain(
      "Comment at 0:11: make this part brighter",
    );

    // Comment mode from C: the note has the keys, is named, and says which moment it is for.
    await act(() => requestPlayerSeek(projectKey, 90));
    await pressC();
    await expect.element(note()).toHaveFocus();
    const described = (note().element().getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual(["Comment at 0:03"]);
    const bar = document.querySelector("[data-testid=comment-bar]")!;
    expect(unnamed(bar)).toEqual([]);
    const tools = bar.querySelector("[role=toolbar][aria-label=Marks]")!;
    expect(
      [...tools.querySelectorAll("button")].map((tool) => [
        nameOf(tool),
        tool.getAttribute("aria-pressed"),
      ]),
    ).toEqual([
      [BOX, "true"],
      [ARROW, "false"],
      [PEN, "false"],
      ["Undo last mark", null],
      ["Clear marks", null],
    ]);
    // In page order: the tools, Cancel and Save, then the note last (Shift+Tab from the note
    // reaches Save; Tab leaves the bar).
    expect([...bar.querySelectorAll("button, textarea")].map(nameOf)).toEqual([
      BOX,
      ARROW,
      PEN,
      "Undo last mark",
      "Clear marks",
      "Cancel",
      "Save comment",
      "Comment",
    ]);
    await userEvent.keyboard("{Escape}");

    // The Comments tab: a named list of rows, one Tab stop, every action named.
    await screen.getByRole("tab", { name: "Comments, 5 waiting" }).click();
    const list = document.querySelector("[role=list][aria-label=Comments]")!;
    expect(list.querySelectorAll("[role=listitem]")).toHaveLength(10);
    expect(unnamed(list)).toEqual([]);
    expect(
      [...list.querySelectorAll<HTMLElement>("[data-comment-main]")].filter(
        (main) => main.tabIndex === 0,
      ),
    ).toHaveLength(1);
    // Each row's main button says its moment, its note and its state.
    expect(mainOf(rows.fixed)!.getAttribute("aria-label")).toBe(
      "Go to comment at 0:01: trim the start. Fixed in v15. Trimmed 2 s off the start",
    );
    expect(mainOf(rows.dismissed)!.getAttribute("aria-label")).toBe(
      "Go to comment at 0:15: drop the shaky shot. Dismissed",
    );
  });

  it("should draw the marks in their own token, not the theme's warning colour", async () => {
    await page.viewport(1440, 900);
    reset();
    await using _screen = await layout();
    await pressC();
    await expect.element(page.getByTestId("comment-still")).toBeVisible();
    await dragOnPicture([0.3, 0.25], [0.7, 0.7]);
    const marks = () => getComputedStyle(document.querySelector("[data-comment-marks]")!).color;
    expect(marks()).toBe("rgb(254, 154, 0)");
    document.documentElement.style.setProperty("--warning", "rgb(10, 200, 10)");
    try {
      expect(marks()).toBe("rgb(254, 154, 0)");
    } finally {
      document.documentElement.style.removeProperty("--warning");
    }
    await userEvent.keyboard("{Escape}");
  });

  describe("screenshots", () => {
    const sizes = [
      ["dark", 1440, 900],
      ["light", 1440, 900],
      ["dark", 1180, 760],
      ["light", 1180, 760],
    ] as const;

    it.each(sizes)(
      "every row state, the focus ring and two cut rows (%s, %i)",
      async (name, w, h) => {
        await page.viewport(w, h);
        using _theme = appTheme(name);
        reset();
        const rows = everyState();
        setComments(Object.values(rows));
        inChat(rows);
        await using screen = await layout(threadA);
        await screen.getByRole("tab", { name: /^Comments/u }).click();
        await expect.element(screen.getByText("trim the start")).toBeVisible();
        await page.screenshot({
          path: `${ROW_SHOTS}/01-rows-fixed-notsent-inmessage-${name}-${w}.png`,
        });
        const scrollTo = (entry: CommentView) =>
          act(() => {
            listScrollerOf().scrollTop = commentRow(entry).offsetTop - listScrollerOf().offsetTop;
          });
        await scrollTo(rows.waiting);
        await page.screenshot({
          path: `${ROW_SHOTS}/02-rows-waiting-sent-leftopen-${name}-${w}.png`,
        });
        await scrollTo(rows.resolved);
        await page.screenshot({
          path: `${ROW_SHOTS}/03-rows-resolved-dismissed-cut-${name}-${w}.png`,
        });
        await act(() => {
          listScrollerOf().scrollTop = listScrollerOf().scrollHeight;
        });
        await page.screenshot({ path: `${ROW_SHOTS}/04-rows-cut-dismissedcut-${name}-${w}.png` });

        // The second cut row's bin, pointed at.
        const binOfLast = commentRow(rows.dismissedCut).querySelector<HTMLElement>(
          "[aria-label^=Delete]",
        )!;
        await page.elementLocator(binOfLast).hover();
        await expect
          .element(page.getByText(binOfLast.getAttribute("aria-label")!, { exact: true }))
          .toBeVisible();
        await page.screenshot({ path: `${ROW_SHOTS}/05-cut-row-bin-tooltip-${name}-${w}.png` });
        await page.getByText("Panel tabs (stand-in)").hover();

        // The first row's main button with keyboard focus, the list at its top.
        await act(() => {
          listScrollerOf().scrollTop = 0;
        });
        await userEvent.keyboard("{Shift}");
        await act(() => mainOf(rows.fixed)!.focus());
        await page.screenshot({ path: `${ROW_SHOTS}/06-first-row-focus-ring-${name}-${w}.png` });
      },
    );

    it.each(sizes.filter(([, w]) => w === 1180))(
      "the tab's label in the narrowest panel, with 4 and 99+ waiting (%s, %i)",
      async (name, w, h) => {
        await page.viewport(w, h);
        using _theme = appTheme(name);
        reset();
        for (const count of [4, 120]) {
          setComments(Array.from({ length: count }, (_, index) => view({ frame: index * 5 })));
          await using screen = await render(stage(threadA, 359), { router: false });
          await screen.getByRole("tab", { name: /^Comments/u }).click();
          await expect
            .element(screen.getByRole("tab", { name: count > 99 ? /99\+ waiting/u : /4 waiting/u }))
            .toBeVisible();
          await page.screenshot({
            path: `${ROW_SHOTS}/07-narrowest-panel-${count > 99 ? "99plus" : count}-${name}-359.png`,
          });
        }
      },
    );
  });
});
