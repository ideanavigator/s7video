// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-034: gestures on the real timeline, with the edit RPCs mocked. A finished gesture sends one
 * batch; nothing is sent while the pointer moves; refused and stale gestures send nothing.
 */
import type { EditDocument, EditOp } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../../index.css";

import { act, fakeTimers, render } from "../../../../test/render";
import { Timeline, type TimelineEditing } from "./Timeline";
import {
  NO_CLIP_TO_SPLIT,
  NOT_ON_SELECTED_CLIP,
  NUDGE_SETTLE_MS,
  type EditApplyOutcome,
  type EditStepOutcome,
  type TimelineNotice,
} from "./timelineEditor";
import { REFUSAL_NOTICE_MS, SERVER_REFUSAL } from "./timelineRefusals";

const LABELS_PX = 112;

const edit: EditDocument = {
  version: 1,
  fps: { num: 30, den: 1 },
  canvas: { width: 1080, height: 1920 },
  media: [
    {
      id: "cam",
      kind: "video",
      path: "assets/cam.mp4",
      fingerprint: { sha256: "ab".repeat(32), size: 10 },
      probe: { durationFrames: 3000, hasVideo: true, hasAudio: true },
    },
  ],
  tracks: [
    {
      kind: "video",
      id: "V1",
      items: [
        { id: "v1", media: "cam", start: 0, duration: 100, in: 0 },
        { id: "v2", media: "cam", start: 100, duration: 100, in: 300, linkId: "L" },
        { id: "v3", media: "cam", start: 300, duration: 100, in: 600 },
      ],
    },
    {
      kind: "sfx",
      id: "S1",
      items: [{ id: "s1", media: "cam", start: 100, duration: 100, in: 300, linkId: "L" }],
    },
  ],
  markers: [],
  metadata: {},
};

interface Harness {
  readonly apply: ReturnType<
    typeof vi.fn<(ops: ReadonlyArray<EditOp>, base: number) => Promise<EditApplyOutcome>>
  >;
  readonly undo: ReturnType<typeof vi.fn<() => Promise<EditStepOutcome>>>;
  readonly redo: ReturnType<typeof vi.fn<() => Promise<EditStepOutcome>>>;
  readonly notify: ReturnType<typeof vi.fn<(notice: TimelineNotice) => void>>;
}

async function mount(
  options: { initialFrame?: number; reply?: EditApplyOutcome; document?: EditDocument } = {},
) {
  await page.viewport(1_280, 800);
  const container = window.document.createElement("div");
  container.style.cssText = "width: 1112px; height: 300px;";
  const harness: Harness = {
    apply: vi.fn(async () => options.reply ?? { _tag: "applied", revision: 8 }),
    undo: vi.fn(async () => ({ _tag: "applied", revision: 9 }) as const),
    redo: vi.fn(async () => ({ _tag: "applied", revision: 10 }) as const),
    notify: vi.fn(),
  };
  const editing = (revision: number): TimelineEditing => ({
    revision,
    canUndo: true,
    canRedo: true,
    actions: {
      apply: harness.apply,
      undo: harness.undo,
      redo: harness.redo,
      notify: harness.notify,
    },
  });
  const actions = editing(7).actions;
  const ui = (document: EditDocument, revision: number, foldedPx?: number) => (
    <Timeline
      foldedPx={foldedPx}
      projectKey="env-1:project-edit"
      document={document}
      playheadVisible
      initialFrame={options.initialFrame ?? 0}
      onSeek={() => {}}
      editing={{ ...editing(revision), actions }}
    />
  );
  const screen = await render(ui(options.document ?? edit, 7), { container, router: false });
  const scroller = container.querySelector<HTMLDivElement>("[data-testid=timeline-scroller]")!;
  const ppf = () => Number(scroller.dataset.pxPerFrame);
  const block = (id: string) =>
    container.querySelector<HTMLElement>(`[data-timeline-item="${id}"]`)!;
  const xOf = (frame: number) =>
    scroller.getBoundingClientRect().left + LABELS_PX + frame * ppf() - scroller.scrollLeft;
  const yOf = (id: string) => {
    const rect = block(id).getBoundingClientRect();
    return rect.top + rect.height / 2;
  };
  const pointer = (
    type: string,
    target: EventTarget,
    x: number,
    y: number,
    init: PointerEventInit = {},
  ) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        button: 0,
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  /** Presses at frame `from` on `id`, moves in `steps` to frame `to`, and releases. */
  const drag = async (
    id: string,
    from: number,
    to: number,
    steps = 100,
    init: PointerEventInit = {},
    y?: number,
  ) => {
    const startY = yOf(id);
    pointer("pointerdown", block(id), xOf(from), startY, init);
    for (let step = 1; step <= steps; step++) {
      const frame = from + ((to - from) * step) / steps;
      pointer("pointermove", window.document, xOf(frame), y ?? startY, init);
    }
    expect(harness.apply).not.toHaveBeenCalled();
    pointer("pointerup", window.document, xOf(to), y ?? startY, init);
    await act(async () => {});
  };
  const key = async (keyName: string, init: KeyboardEventInit = {}) => {
    scroller.dispatchEvent(
      new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true, ...init }),
    );
    await act(async () => {});
  };
  return { screen, container, scroller, harness, ui, block, xOf, yOf, pointer, drag, key };
}

/** The edit with a caption track, as "add captions" writes it (S7V-075). */
const captioned: EditDocument = {
  ...edit,
  tracks: [
    ...edit.tracks,
    {
      kind: "caption",
      id: "C1",
      label: "Captions",
      metadata: { s7: { source: "transcript" } },
      items: [{ id: "c1", start: 10, duration: 80, text: "hello there" }],
    },
  ],
};

describe("Timeline editing (S7V-034)", () => {
  // S7V-104 AC-6: a 0.3 s sound in a 10-minute edit is under a pixel at fit zoom. It draws 12 px
  // wide, says it is a sound, and a click chooses it; its frames don't change.
  it("draws a 0.3 s sound 12 px wide with its marker, and a click chooses it", async () => {
    const long: EditDocument = {
      ...edit,
      media: [
        { ...edit.media[0]!, probe: { durationFrames: 18_000, hasVideo: true, hasAudio: true } },
      ],
      tracks: [
        {
          kind: "video",
          id: "V1",
          items: [{ id: "v1", media: "cam", start: 0, duration: 18_000, in: 0 }],
        },
        {
          kind: "sfx",
          id: "S1",
          items: [{ id: "whoosh", media: "cam", start: 9_000, duration: 9, in: 0 }],
        },
      ],
    };
    const view = await mount({ document: long });
    await using _screen = view.screen;
    const whoosh = view.block("whoosh");
    expect(9 * Number(view.scroller.dataset.pxPerFrame)).toBeLessThan(1);
    const box = whoosh.getBoundingClientRect();
    expect(box.width).toBeGreaterThanOrEqual(12);
    expect(box.width).toBeLessThan(13);
    expect(whoosh.dataset.start).toBe("9000");
    expect(whoosh.dataset.duration).toBe("9");
    const marker = whoosh.querySelector<HTMLElement>("[data-short-sound]")!;
    expect(getComputedStyle(marker).display).toBe("flex");
    expect(marker.querySelector("svg")).not.toBeNull();
    const x = box.left + box.width - 2;
    const fill = whoosh.style.background;
    view.pointer("pointerdown", whoosh, x, view.yOf("whoosh"));
    view.pointer("pointerup", window.document, x, view.yOf("whoosh"));
    await act(async () => {});
    expect(whoosh.dataset.selected).toBe("true");
    // Chosen is a stronger fill, not a ring like focus (AC-9).
    expect(whoosh.style.background).not.toBe(fill);
    expect(getComputedStyle(whoosh).boxShadow).not.toMatch(/2px inset/u);
    expect(view.harness.apply).not.toHaveBeenCalled();
    // A long clip shows no marker.
    expect(view.block("v1").querySelector("[data-short-sound]")).toBeNull();
  });

  it("leaves captions read-only: no drag, trim, split or delete of a caption (S7V-075)", async () => {
    const view = await mount({ document: captioned, initialFrame: 50 });
    await using _screen = view.screen;
    expect(view.block("c1").dataset.readonly).toBe("true");
    expect(view.block("c1").textContent).toContain("hello there");
    // For the UX review: the Captions row, in the repo's ignored test-results folder.
    await page.screenshot({ path: "../../../../../../test-results/S7V-075/timeline-captions.png" });
    await view.drag("c1", 50, 200, 10, { metaKey: true });
    await view.drag("c1", 89.6, 60, 10, { metaKey: true });
    expect(view.harness.apply).not.toHaveBeenCalled();
    expect(view.block("c1").dataset.selected).toBe("false");
    // A split at the playhead with nothing selected splits the video, never the caption (a press
    // on a caption seeks, so the playhead is somewhere inside v1).
    await view.key("s");
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    const [ops] = view.harness.apply.mock.calls[0]!;
    expect(ops.map((op) => op._tag === "splitItem" && op.itemId)).toEqual(["v1"]);
  });

  it("sends one batch for a 100-step drag, and none while the pointer moves", async () => {
    const view = await mount();
    await using _screen = view.screen;
    await view.drag("v3", 350, 470, 100, { metaKey: true });
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    expect(view.harness.apply).toHaveBeenCalledWith(
      [{ _tag: "moveItem", itemId: "v3", start: 420 }],
      7,
    );
  });

  it("moves a linked pair as one op; the server carries the linked item", async () => {
    const view = await mount();
    await using _screen = view.screen;
    await view.drag("v2", 150, 200, 20, { metaKey: true });
    expect(view.harness.apply).toHaveBeenCalledWith(
      [{ _tag: "moveItem", itemId: "v2", start: 150 }],
      7,
    );
  });

  it("trims from a clip's edge", async () => {
    const view = await mount();
    await using _screen = view.screen;
    // Pressed just inside v3's right edge.
    await view.drag("v3", 399.6, 350, 10, { metaKey: true });
    expect(view.harness.apply).toHaveBeenCalledWith(
      [{ _tag: "trimItem", itemId: "v3", edge: "end", frame: 350 }],
      7,
    );
  });

  it("refuses a move onto another clip: nothing is sent and the clip shows blocked", async () => {
    const view = await mount();
    await using _screen = view.screen;
    // The status area is on the page before anything is refused, so its sentence is announced.
    const refusal = view.container.querySelector<HTMLElement>("[data-testid=timeline-refusal]")!;
    expect(refusal.getAttribute("role")).toBe("status");
    expect(refusal.checkVisibility()).toBe(true);
    expect(refusal.textContent).toBe("");
    const startY = view.yOf("v3");
    view.pointer("pointerdown", view.block("v3"), view.xOf(350), startY, { metaKey: true });
    view.pointer("pointermove", window.document, view.xOf(150), startY, { metaKey: true });
    const ghost = view.container.querySelector<HTMLElement>('[data-timeline-ghost="v3"]')!;
    expect(ghost.dataset.blocked).toBe("true");
    view.pointer("pointerup", window.document, view.xOf(150), startY, { metaKey: true });
    await act(async () => {});
    expect(view.harness.apply).not.toHaveBeenCalled();
    expect(view.block("v3").dataset.blocked).toBe("true");
    expect(Number(view.block("v3").dataset.start)).toBe(300);
    expect(view.container.querySelector("[data-timeline-ghost]")).toBeNull();
    // S7V-106: and says why, near the timeline, with the words that do it in the chat.
    expect(refusal.textContent).toBe(
      "There's already a clip there. Drop it on an empty spot, or say “move the last part to 0:03”.",
    );
    // For the UX review, in the repo's ignored test-results folder.
    await page.screenshot({ path: "../../../../../../test-results/S7V-106/timeline-refusal.png" });
    // The next gesture clears it.
    view.pointer("pointerdown", view.scroller, view.xOf(250.5), 10);
    view.pointer("pointerup", view.scroller, view.xOf(250.5), 10);
    await act(async () => {});
    expect(refusal.textContent).toBe("");
  });

  it("keeps a refused drop's note for 4 s, then lets it go (S7V-106)", async () => {
    const view = await mount();
    await using _screen = view.screen;
    using _timers = fakeTimers();
    await view.drag("v3", 350, 150, 10, { metaKey: true });
    const refusal = view.container.querySelector<HTMLElement>("[data-testid=timeline-refusal]")!;
    expect(refusal.textContent).toContain("There's already a clip there.");
    await vi.advanceTimersByTimeAsync(REFUSAL_NOTICE_MS - 1);
    expect(refusal.textContent).toContain("There's already a clip there.");
    await vi.advanceTimersByTimeAsync(1);
    expect(refusal.textContent).toBe("");
  });

  it("refuses a video clip dragged onto the sound effects track", async () => {
    const view = await mount();
    await using _screen = view.screen;
    await view.drag("v3", 350, 352, 10, { metaKey: true }, view.yOf("s1"));
    expect(view.harness.apply).not.toHaveBeenCalled();
    expect(view.container.querySelector("[data-testid=timeline-refusal]")!.textContent).toBe(
      "That track holds a different kind of clip. Drop it on a track like the one it came from.",
    );
    // A key on the timeline is the next gesture too.
    await view.key("ArrowLeft");
    expect(view.container.querySelector("[data-testid=timeline-refusal]")!.textContent).toBe("");
  });

  it("snaps the dragged edge onto the playhead within 8 px, and not while cmd is held", async () => {
    const view = await mount({ initialFrame: 260 });
    await using _screen = view.screen;
    const ppf = Number(view.scroller.dataset.pxPerFrame);
    // v3's start edge dropped 6 px before the playhead lands on it.
    const off = 6 / ppf;
    await view.drag("v3", 350, 350 - 40 - off, 30);
    expect(view.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "moveItem", itemId: "v3", start: 260 }],
      7,
    );
    const loose = await mount({ initialFrame: 260 });
    await using _loose = loose.screen;
    await loose.drag("v3", 350, 350 - 40 - off, 30, { metaKey: true });
    expect(loose.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "moveItem", itemId: "v3", start: Math.round(260 - off) }],
      7,
    );
  });

  it("cancels a drag when the assistant's edit lands mid-gesture, and sends nothing", async () => {
    const view = await mount();
    await using _screen = view.screen;
    const startY = view.yOf("v3");
    view.pointer("pointerdown", view.block("v3"), view.xOf(350), startY, { metaKey: true });
    view.pointer("pointermove", window.document, view.xOf(450), startY, { metaKey: true });
    expect(view.container.querySelector('[data-timeline-ghost="v3"]')).not.toBeNull();
    await view.screen.rerender(view.ui(edit, 8));
    expect(view.harness.notify).toHaveBeenCalledWith({ kind: "changed-elsewhere" });
    expect(view.container.querySelector("[data-timeline-ghost]")).toBeNull();
    view.pointer("pointerup", window.document, view.xOf(450), startY, { metaKey: true });
    await act(async () => {});
    expect(view.harness.apply).not.toHaveBeenCalled();
  });

  it("says plainly that a change the server refused went back (S7V-106)", async () => {
    const view = await mount({ reply: { _tag: "refused", message: "item v3 overlaps v4 at 450" } });
    await using _screen = view.screen;
    await view.drag("v3", 350, 450, 10, { metaKey: true });
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector("[data-testid=timeline-refusal]")!.textContent).toBe(
      SERVER_REFUSAL,
    );
    expect(view.block("v3").dataset.blocked).toBe("true");
  });

  it("says the same for a split the server refused, which moved no clip (S7V-106)", async () => {
    const view = await mount({
      initialFrame: 40,
      reply: { _tag: "refused", message: "item v1 cannot split at 40" },
    });
    await using _screen = view.screen;
    await view.key("s");
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector("[data-testid=timeline-refusal]")!.textContent).toBe(
      SERVER_REFUSAL,
    );
  });

  it("tells the user to try again when the server reports a stale revision", async () => {
    const view = await mount({ reply: { _tag: "conflict" } });
    await using _screen = view.screen;
    await view.drag("v3", 350, 450, 10, { metaKey: true });
    expect(view.harness.notify).toHaveBeenCalledWith({ kind: "changed-elsewhere" });
    expect(view.container.querySelector("[data-timeline-ghost]")).toBeNull();
  });

  it("splits, deletes, ripple deletes, undoes and redoes from the keyboard", async () => {
    const view = await mount({ initialFrame: 40 });
    await using _screen = view.screen;
    await view.key("s");
    expect(view.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "splitItem", itemId: "v1", atFrame: 40 }],
      7,
    );
    // Selecting v3 (a click) then Delete leaves a gap; shift+Delete closes it.
    view.pointer("pointerdown", view.block("v3"), view.xOf(350), view.yOf("v3"));
    view.pointer("pointerup", window.document, view.xOf(350), view.yOf("v3"));
    await act(async () => {});
    expect(view.block("v3").dataset.selected).toBe("true");
    await view.screen.rerender(view.ui(edit, 8));
    await view.key("Delete");
    expect(view.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "deleteItem", itemIds: ["v3"], ripple: false }],
      8,
    );
    view.pointer("pointerdown", view.block("v1"), view.xOf(50), view.yOf("v1"));
    view.pointer("pointerup", window.document, view.xOf(50), view.yOf("v1"));
    await act(async () => {});
    await view.key("Delete", { shiftKey: true });
    expect(view.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "deleteItem", itemIds: ["v1"], ripple: true }],
      8,
    );
    await view.key("z", { metaKey: true });
    expect(view.harness.undo).toHaveBeenCalledTimes(1);
    await view.key("z", { metaKey: true, shiftKey: true });
    expect(view.harness.redo).toHaveBeenCalledTimes(1);
  });

  // S7V-122: folding the tracks for a list hides the chosen clip, so it lets go of it.
  it("lets go of the chosen clip when the tracks fold, so Delete removes nothing out of sight", async () => {
    const view = await mount();
    await using _screen = view.screen;
    const choose = async (id: string, frame: number) => {
      view.pointer("pointerdown", view.block(id), view.xOf(frame), view.yOf(id));
      view.pointer("pointerup", window.document, view.xOf(frame), view.yOf(id));
      await act(async () => {});
      expect(view.block(id).dataset.selected).toBe("true");
    };
    const deleteButton = view.screen.getByRole("button", { name: "Delete, leave a gap" });
    const closeGapButton = view.screen.getByRole("button", { name: "Delete and close the gap" });
    const nothingDeletes = async (id: string) => {
      expect(view.block(id).dataset.selected).toBe("false");
      await expect.element(deleteButton).toHaveAttribute("aria-disabled", "true");
      await expect.element(closeGapButton).toHaveAttribute("aria-disabled", "true");
      await view.key("Delete");
      await view.key("Delete", { shiftKey: true });
      await view.key("Backspace");
      expect(view.harness.apply).not.toHaveBeenCalled();
    };
    await choose("v3", 350);
    expect(deleteButton.element().getAttribute("aria-disabled")).toBeNull();
    // Folding to the toolbar and ruler lets go of it.
    await view.screen.rerender(view.ui(edit, 7, 56));
    await nothingDeletes("v3");
    // A partial fold (a wide picture, S7V-122) shows some tracks, and a clip there can be
    // chosen; once the folded timeline changes height, its track may be out of sight, so the
    // choice goes.
    await view.screen.rerender(view.ui(edit, 7, 189));
    await choose("v1", 50);
    expect(deleteButton.element().getAttribute("aria-disabled")).toBeNull();
    await view.screen.rerender(view.ui(edit, 7, 66));
    await nothingDeletes("v1");
    // Unfolded again, nothing comes back chosen.
    await view.screen.rerender(view.ui(edit, 7));
    expect(view.block("v1").dataset.selected).toBe("false");
    expect(view.block("v3").dataset.selected).toBe("false");
  });

  // S7V-101: "click a clip, press S" splits where the click was; S off every clip says why.
  it("moves the playhead to a click on a clip, so S splits there, and says when S finds no clip", async () => {
    const view = await mount({ initialFrame: 250 });
    await using _screen = view.screen;
    await view.key("s");
    expect(view.harness.apply).not.toHaveBeenCalled();
    expect(view.harness.notify).toHaveBeenCalledWith({
      kind: "refused",
      message: NO_CLIP_TO_SPLIT,
    });
    view.pointer("pointerdown", view.block("v3"), view.xOf(340.5), view.yOf("v3"));
    view.pointer("pointerup", window.document, view.xOf(340.5), view.yOf("v3"));
    await act(async () => {});
    await view.key("s");
    expect(view.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "splitItem", itemId: "v3", atFrame: 340 }],
      7,
    );
  });

  it("does not move the playhead when the browser cancels a press on a clip", async () => {
    const view = await mount({ initialFrame: 250 });
    await using _screen = view.screen;
    view.pointer("pointerdown", view.block("v3"), view.xOf(340.5), view.yOf("v3"));
    view.pointer("pointercancel", window.document, view.xOf(340.5), view.yOf("v3"));
    await act(async () => {});
    // The playhead stayed in the gap: S has nothing under it to split.
    await view.key("s");
    expect(view.harness.apply).not.toHaveBeenCalled();
  });

  it("says when the playhead is on another clip than the selected one", async () => {
    const view = await mount({ initialFrame: 0 });
    await using _screen = view.screen;
    // Select v1 with a click (the playhead moves into it), then move the playhead onto v3.
    view.pointer("pointerdown", view.block("v1"), view.xOf(50.5), view.yOf("v1"));
    view.pointer("pointerup", window.document, view.xOf(50.5), view.yOf("v1"));
    await act(async () => {});
    view.pointer("pointerdown", view.scroller, view.xOf(340.5), 10);
    view.pointer("pointerup", view.scroller, view.xOf(340.5), 10);
    await act(async () => {});
    view.harness.notify.mockClear();
    await view.key("s");
    expect(view.harness.apply).not.toHaveBeenCalled();
    expect(view.harness.notify).toHaveBeenCalledWith({
      kind: "refused",
      message: NOT_ON_SELECTED_CLIP,
    });
  });

  it("keeps a drag of a clip from moving the playhead", async () => {
    const view = await mount({ initialFrame: 250 });
    await using _screen = view.screen;
    await view.drag("v3", 350, 470, 20, { metaKey: true });
    view.harness.apply.mockClear();
    await view.screen.rerender(view.ui(edit, 8));
    // The playhead stayed in the gap: S has no clip to split.
    await view.key("s");
    expect(view.harness.apply).not.toHaveBeenCalled();
  });

  it("makes one move of a burst of arrow nudges", async () => {
    const view = await mount();
    using _timers = fakeTimers();
    await using _screen = view.screen;
    view.pointer("pointerdown", view.block("v3"), view.xOf(350), view.yOf("v3"));
    view.pointer("pointerup", window.document, view.xOf(350), view.yOf("v3"));
    await act(async () => {});
    for (let index = 0; index < 4; index++) await view.key("ArrowRight");
    await view.key("ArrowLeft");
    await view.key("ArrowRight", { shiftKey: true });
    expect(view.harness.apply).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(NUDGE_SETTLE_MS);
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    expect(view.harness.apply).toHaveBeenCalledWith(
      [{ _tag: "moveItem", itemId: "v3", start: 333 }],
      7,
    );
  });

  it("lets the next gesture start while the last one is saved, and sends it on the new revision", async () => {
    const view = await mount();
    await using _screen = view.screen;
    let reply: (outcome: EditApplyOutcome) => void = () => {};
    view.harness.apply.mockImplementationOnce(
      () => new Promise<EditApplyOutcome>((resolve) => (reply = resolve)),
    );
    await view.drag("v3", 350, 450, 10, { metaKey: true });
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    // While that save runs, a trim of v1 starts, previews and ends.
    const y = view.yOf("v1");
    view.pointer("pointerdown", view.block("v1"), view.xOf(99.6), y, { metaKey: true });
    view.pointer("pointermove", window.document, view.xOf(80), y, { metaKey: true });
    expect(view.container.querySelector('[data-timeline-ghost="v1"]')).not.toBeNull();
    view.pointer("pointerup", window.document, view.xOf(80), y, { metaKey: true });
    await act(async () => {});
    // It waits for the first reply and the revision it made, then goes on that revision.
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    await act(async () => reply({ _tag: "applied", revision: 8 }));
    expect(view.harness.apply).toHaveBeenCalledTimes(1);
    const moved = structuredClone(edit) as unknown as {
      tracks: Array<{ items: Array<{ id: string; start: number }> }>;
    };
    moved.tracks[0]!.items[2]!.start = 400;
    await view.screen.rerender(view.ui(moved as unknown as EditDocument, 8));
    expect(view.harness.notify).not.toHaveBeenCalled();
    expect(view.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "trimItem", itemId: "v1", edge: "end", frame: 80 }],
      8,
    );
  });

  it("drops only a pending nudge on undo, from the keys or the toolbar; redo still redoes", async () => {
    const view = await mount();
    await using _screen = view.screen;
    using _timers = fakeTimers();
    const select = async (id: string, frame: number) => {
      view.pointer("pointerdown", view.block(id), view.xOf(frame), view.yOf(id));
      view.pointer("pointerup", window.document, view.xOf(frame), view.yOf(id));
      await act(async () => {});
    };
    await select("v3", 350);
    await view.key("ArrowRight");
    await view.key("ArrowRight");
    expect(view.container.querySelector('[data-timeline-ghost="v3"]')).not.toBeNull();
    await view.key("z", { metaKey: true });
    expect(view.harness.undo).not.toHaveBeenCalled();
    expect(view.container.querySelector("[data-timeline-ghost]")).toBeNull();
    await vi.advanceTimersByTimeAsync(NUDGE_SETTLE_MS);
    expect(view.harness.apply).not.toHaveBeenCalled();

    await view.key("ArrowLeft");
    await view.screen.getByRole("button", { name: "Undo" }).click();
    expect(view.harness.undo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(NUDGE_SETTLE_MS);
    expect(view.harness.apply).not.toHaveBeenCalled();

    // With nothing pending, undo goes to the server.
    await view.key("z", { metaKey: true });
    expect(view.harness.undo).toHaveBeenCalledTimes(1);

    await view.key("ArrowRight");
    await view.key("z", { metaKey: true, shiftKey: true });
    expect(view.harness.redo).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(NUDGE_SETTLE_MS);
    expect(view.harness.apply).not.toHaveBeenCalled();
  });

  it("shows a resize cursor on a clip's edge zones only", async () => {
    const view = await mount();
    await using _screen = view.screen;
    const y = view.yOf("v3");
    view.pointer("pointermove", view.block("v3"), view.xOf(399.6), y);
    expect(getComputedStyle(view.block("v3")).cursor).toBe("ew-resize");
    view.pointer("pointermove", view.block("v3"), view.xOf(350), y);
    expect(getComputedStyle(view.block("v3")).cursor).toBe("grab");
  });

  it("moves a clip too narrow for edge zones, even when pressed at its edge", async () => {
    const narrow = structuredClone(edit) as unknown as {
      tracks: Array<{ items: Array<{ id: string; start: number; duration: number }> }>;
    };
    // At this zoom 2 frames are well under 18 px.
    narrow.tracks[0]!.items[2]!.duration = 2;
    const view = await mount();
    await using _screen = view.screen;
    await view.screen.rerender(view.ui(narrow as unknown as EditDocument, 7));
    expect(view.block("v3").getBoundingClientRect().width).toBeLessThan(18);
    // Select it, so its drawn handles would exist, then drag from its right edge.
    view.pointer("pointerdown", view.block("v3"), view.xOf(301.9), view.yOf("v3"));
    view.pointer("pointerup", window.document, view.xOf(301.9), view.yOf("v3"));
    await act(async () => {});
    expect(view.block("v3").querySelector("[data-trim-handle]")).not.toBeNull();
    for (const handle of view.block("v3").querySelectorAll("[data-trim-handle]")) {
      expect(getComputedStyle(handle).display).toBe("none");
    }
    await view.drag("v3", 301.9, 351.9, 10, { metaKey: true });
    expect(view.harness.apply).toHaveBeenLastCalledWith(
      [{ _tag: "moveItem", itemId: "v3", start: 350 }],
      7,
    );
  });
});
