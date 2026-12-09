// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** S7V-083: comment mode, the ruler's pins and the Comments tab in the Editor, with RPC mocks. */
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  CommentAnnotation,
  type CommentId,
  CommentsError,
  type CommentShape,
  type CommentState,
  type CommentView,
  EnvironmentId,
  type MediaAsset,
  ProjectId,
  commentStillPath,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import type { ProjectCommentsState } from "../../editor/commentStore";
import {
  type ProjectEditState,
  rememberPlayerFrame,
  requestPlayerSeek,
  subscribePlayerSeek,
  useEditPlayerStore,
} from "../../editor/editStore";
import type { MediaLibraryState } from "../../state/media";

const state = vi.hoisted(() => ({
  edit: { _tag: "loading" } as ProjectEditState,
  library: { _tag: "loading" } as MediaLibraryState,
  comments: { _tag: "loading" } as ProjectCommentsState,
}));
const commands = vi.hoisted(() => ({
  frameStill: vi.fn(),
  create: vi.fn(),
  still: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  reopen: vi.fn(),
  dismiss: vi.fn(),
}));
const toasts = vi.hoisted(() => ({ add: vi.fn() }));
const confirm = vi.hoisted(() => ({ request: vi.fn(async () => true) }));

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
  useProjectVersions: () => ({ _tag: "loading" }) as never,
  useCaptionStills: () => ({ _tag: "none" }) as never,
  useSpeechModelStatus: () => null,
}));
vi.mock(import("../../editor/commentStore"), async (importOriginal) => ({
  ...(await importOriginal()),
  useProjectComments: () => state.comments,
}));
vi.mock(import("../../editor/exportFiles"), async (importOriginal) => ({
  ...(await importOriginal()),
  useWorkspaceRoot: () => "/Users/me/Movies/Charger reel",
  useCanRevealFiles: () => true,
  useExportFileSize: () => null,
  useExportFileCheck: () => async () => "present" as const,
}));
vi.mock(import("../../state/media"), () => ({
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
                  : // A split or an undo from the timeline's keys: applied, nothing to show.
                    vi.fn(async () => ({ _tag: "Success", value: { revision: 8 } }));
  }) as never,
}));
vi.mock(import("../../assets/assetUrls"), () => ({
  useAssetUrlState: (() => ({ _tag: "Success", url: "" })) as never,
  useAssetUrlMinter: (() => async () => null) as never,
}));

import "../../index.css";

import { shouldTypeToFocusComposer } from "../chat/composerFocusRedirect";
import { NOTE_PLACEHOLDER } from "./CommentBar";
import { STILL_FAILED_TEXT, STILL_LOADING_TEXT } from "./CommentLayer";
import { SAVED_WITHOUT_PICTURE } from "./commentMode";
import { COMMENTS_DAMAGED_TEXT, COMMENTS_EMPTY_TEXT } from "./CommentsTab";
import EditorPanel, { COMMENT_OFF_TEXT } from "./EditorPanel";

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
    readonly fixed?: { readonly version: number; readonly note: string };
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
        : { resolution: { by: "assistant", at: 1_800_000_100_000, ...overrides.fixed } }),
      ...(overrides.picture === false ? {} : { stillPath: commentStillPath(id) }),
    },
    place:
      overrides.frame === "cut"
        ? { cut: true }
        : typeof overrides.frame === "object"
          ? { cut: true, cutInVersion: overrides.frame.cutIn }
          : { timelineFrame: frame, itemId: "a" },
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
  rememberPlayerFrame(projectKey, 0);
  for (const command of Object.values(commands)) command.mockReset();
  toasts.add.mockReset();
  confirm.request.mockClear();
  setEdit(canvas);
  setComments([]);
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

const panel = () => <EditorPanel environmentId={environmentId} projectId={projectId} />;

/** The app at its window size, as `EditorPanel.browser.test.tsx` lays it out (S7V-076). */
const layout = () =>
  render(
    <div className="flex h-screen w-screen bg-background text-foreground">
      <div className="w-[255px] shrink-0 border-r text-sm text-muted-foreground">
        Sidebar (stand-in)
      </div>
      <div className="flex min-w-0 flex-1">
        <div className="flex min-w-0 flex-1 items-center justify-center border-r text-sm text-muted-foreground">
          Chat column (stand-in)
        </div>
        <div className="flex h-full flex-col" style={{ width: "60%" }}>
          <div className="flex h-[52px] shrink-0 items-center border-b px-3 text-sm text-muted-foreground">
            Panel tabs (stand-in)
          </div>
          <div className="min-h-0 flex-1">{panel()}</div>
        </div>
      </div>
    </div>,
    { router: false },
  );

const commentButton = () => page.getByTestId("editor-comment");
const layer = () => document.querySelector<HTMLElement>("[data-testid=comment-layer]")!;
const note = () => page.getByRole("textbox", { name: "Comment", exact: true });
const marks = () =>
  [...layer().querySelectorAll("[data-mark]")].map((mark) => mark.getAttribute("data-mark"));
const picture = () => document.querySelector<HTMLElement>("[data-canvas]")!.getBoundingClientRect();

/** Presses C with focus on the player, as after a pause. */
const pressC = async () => {
  await act(() => document.querySelector<HTMLElement>("[role=group][aria-label^=Player]")!.focus());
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
    for (const name of ["Box", "Arrow", "Pen", "Undo last mark", "Clear marks"]) {
      await expect.element(tools.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect
      .element(tools.getByRole("button", { name: "Box" }))
      .toHaveAttribute("aria-pressed", "true");
    // The player holds its frame: its own controls wait, and the tabs make room.
    expect(
      screen.getByRole("button", { name: "Play", exact: true }).element().closest("[inert]"),
    ).not.toBeNull();
    expect(screen.getByRole("tablist", { name: "Editor views" }).query()).toBeNull();
    await expect.element(screen.getByPlaceholder(NOTE_PLACEHOLDER)).toBeVisible();

    // Letters go into the note, never to the chat: C and S are text here.
    await userEvent.keyboard("cuts");
    await expect.element(note()).toHaveValue("cuts");

    await userEvent.keyboard("{Escape}");
    await expect.element(screen.getByRole("tablist", { name: "Editor views" })).toBeVisible();
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    expect(commands.create).not.toHaveBeenCalled();
    // Focus stays in the Editor, so the next C is the Editor's again.
    await expect.element(commentButton()).toHaveFocus();
    await userEvent.keyboard("c");
    await expect.element(note()).toHaveValue("");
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
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox", { name: "Comment", exact: true }).query()).toBeNull();
  });

  it("saves one comment with its marks as shares of the frame and the picture with them burned in", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout();
    await act(() => requestPlayerSeek(projectKey, 90));
    await commentButton().click();
    await expect.element(screen.getByTestId("comment-still")).toBeVisible();

    await dragOnPicture([0.2, 0.1], [0.6, 0.3]);
    await screen.getByRole("button", { name: "Arrow", exact: true }).click();
    await dragOnPicture([0.9, 0.9], [0.5, 0.6]);
    await screen.getByRole("button", { name: "Pen", exact: true }).click();
    await dragOnPicture([0.1, 0.7], [0.3, 0.75]);
    expect(marks()).toEqual(["box", "arrow", "pen"]);
    await screen.getByRole("button", { name: "Undo last mark" }).click();
    expect(marks()).toEqual(["box", "arrow"]);

    await note().fill("make this brighter");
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
    const shown = getComputedStyle(document.documentElement).getPropertyValue("--warning");
    const probe = document.createElement("canvas").getContext("2d")!;
    probe.fillStyle = shown;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    expect([edge.r, edge.g, edge.b]).toEqual([r, g, b]);

    // Back to the edit, on the Comments tab; nothing was asked of the edit.
    await expect
      .element(screen.getByRole("tab", { name: /^Comments/u }))
      .toHaveAttribute("aria-selected", "true");
    expect(document.querySelector("[data-testid=comment-bar]")).toBeNull();
    expect(toasts.add).not.toHaveBeenCalled();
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
    for (const name of ["Box", "Arrow", "Pen"]) {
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
    await expect.element(screen.getByRole("button", { name: "Box", exact: true })).toBeDisabled();
    await note().fill("the music is too loud");
    await screen.getByRole("button", { name: "Save comment" }).click();
    await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
    expect(
      (commands.create.mock.calls[0]![0] as { input: Record<string, unknown> }).input,
    ).not.toHaveProperty("stillPng");
    await vi.waitFor(() => expect(document.querySelector("[data-testid=comment-bar]")).toBeNull());
  });

  it("keeps the note when the server refuses: a gap, then an edit that moved on", async () => {
    await page.viewport(1440, 900);
    reset();
    await using screen = await layout();
    // Frame 460 is in the gap between the two clips.
    await act(() => requestPlayerSeek(projectKey, 460));
    await commentButton().click();
    await expect.element(screen.getByTestId("comment-still")).toBeVisible();
    commands.create.mockResolvedValueOnce(
      refused("no-clip", "There is no clip at this moment to comment on."),
    );
    await note().fill("add a clip here");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByText("There is no clip at this moment to comment on."))
      .toBeVisible();
    await expect.element(note()).toHaveValue("add a clip here");
    expect(commands.create.mock.calls[0]![0]).toMatchObject({ input: { timelineFrame: 460 } });

    // The assistant changes the edit meanwhile: the frame is read again, once, in the new edit.
    commands.create.mockResolvedValueOnce(
      refused(
        "edit-changed",
        "The edit changed while you were writing. Check the moment and save the comment again.",
      ),
    );
    setEdit(PORTRAIT, 8);
    await screen.rerender(
      <div className="flex h-screen w-screen bg-background text-foreground">
        <div className="w-[255px] shrink-0 border-r text-sm text-muted-foreground">
          Sidebar (stand-in)
        </div>
        <div className="flex min-w-0 flex-1">
          <div className="flex min-w-0 flex-1 items-center justify-center border-r text-sm text-muted-foreground">
            Chat column (stand-in)
          </div>
          <div className="flex h-full flex-col" style={{ width: "60%" }}>
            <div className="flex h-[52px] shrink-0 items-center border-b px-3 text-sm text-muted-foreground">
              Panel tabs (stand-in)
            </div>
            <div className="min-h-0 flex-1">{panel()}</div>
          </div>
        </div>
      </div>,
    );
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

  it("turns Comment off, with the reason, while a version or a clip from Media plays", async () => {
    reset();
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
        .element(screen.getByRole("tab", { name: "Comments (2)" }))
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

      // Arrow keys walk the pins in the order they sit on the ruler.
      await act(() => (pin.element() as HTMLElement).focus());
      await userEvent.keyboard("{ArrowRight}");
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "Comment at 0:20: caption too small",
      );
      expect(seeks).toEqual([360, 420]);
    } finally {
      stop();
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
    await screen.getByRole("tab", { name: "Comments (3)" }).click();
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
      "Reopen comment at 0:05",
      "Dismiss comment at 0:05",
      "Delete comment at 0:05",
    ]);
    await expect
      .element(row(fixed).getByText("Fixed in v15 · Trimmed 2 s off the start"))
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
    expect(confirm.request).toHaveBeenCalledTimes(1);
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
    // Four tabs fit the panel on one line, with a two-digit count.
    setComments(Array.from({ length: 120 }, (_, index) => view({ frame: index * 5 })));
    await screen.rerender(null);
    await using crowded = await layout();
    const tabs = crowded.getByRole("tablist", { name: "Editor views" }).getByRole("tab").elements();
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Versions",
      "Comments (99+)",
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
        await screen.getByRole("button", { name: "Arrow", exact: true }).click();
        await dragOnPicture([0.9, 0.95], [0.72, 0.84]);
        await page.screenshot({ path: `${SHOTS}/04-comment-mode-arrow-${name}-${w}.png` });
        await screen.getByRole("button", { name: "Pen", exact: true }).click();
        await dragOnPicture([0.1, 0.1], [0.25, 0.12]);
        await note().fill("make this brighter");
        await page.screenshot({ path: `${SHOTS}/05-comment-mode-pen-and-note-${name}-${w}.png` });
        await userEvent.keyboard("{Escape}");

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
      await expect.element(screen.getByText(/^Fixed in v15/u)).toBeVisible();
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
      await page.screenshot({ path: `${SHOTS}/12-comment-picture-full-size-${name}-${w}.png` });
      await userEvent.keyboard("{Escape}");
      await screen.unmount();

      setComments([view({ frame: 360 })], "The saved comments could not be read.");
      await using damaged = await layout();
      await damaged.getByRole("tab", { name: /^Comments/u }).click();
      await expect.element(damaged.getByText(COMMENTS_DAMAGED_TEXT)).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/13-comments-damaged-file-warning-${name}-${w}.png` });
    });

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
