// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-152: the clip Search opens ends in view, inside the Media list's room, with focus. Its place
 * in the list counts clips being added (S7V-105) and files that could not be added (S7V-106).
 * With the app's CSS, so the list is bounded and draws only the rows near what is in view.
 */
import { type MediaAsset, type MediaImporting, ProjectId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "../../index.css";

import { act, fakeTimers, render } from "../../../test/render";
import { AssetsList, type AssetsListProps, type CouldNotAdd } from "./AssetsTab";

const asset = (id: string): MediaAsset => ({
  id,
  kind: "video",
  label: `${id}.mp4`,
  storage: "reference",
  location: `/Users/me/Movies/${id}.mp4`,
  state: "ready",
  sizeBytes: 2_208_029_958,
  durationFrames: 4_800,
  fps: { num: 30, den: 1 },
  width: 3840,
  height: 2160,
  hasVideo: true,
  hasAudio: true,
  hasThumbnail: true,
  proxy: { status: "none" },
});

const clips = (count: number) =>
  Array.from({ length: count }, (_, index) => asset(`clip-${index}`));

const couldNotAddRows = (count: number): ReadonlyArray<CouldNotAdd> =>
  Array.from({ length: count }, (_, index) => ({
    sourcePath: `/Users/me/Movies/busy-${index}.mp4`,
    label: `busy-${index}.mp4`,
    mode: "reference" as const,
  }));

const addingRows = (count: number): ReadonlyArray<MediaImporting> =>
  Array.from({ length: count }, (_, index) => ({
    key: `attachment-${index}`,
    label: `sent-${index}.mp4`,
    progress: 0.5,
  }));

const listProps = (
  options: {
    readonly items: ReadonlyArray<MediaAsset>;
    readonly importing?: ReadonlyArray<MediaImporting>;
  } & Partial<AssetsListProps>,
): AssetsListProps => {
  const { items, importing = [], ...rest } = options;
  return {
    state: {
      _tag: "ready",
      snapshot: {
        projectId: ProjectId.make("project-1"),
        fps: { num: 30, den: 1 },
        items,
        importing,
      },
    },
    renderThumbnail: () => <span>thumb</span>,
    canAddFiles: false,
    onDropFiles: vi.fn(),
    onOpen: vi.fn(),
    onRelink: vi.fn(),
    onRemove: vi.fn(),
    ...rest,
  };
};

/** A bounded column, as in the Editor's tab room. */
const room = (height = 480) => {
  const element = document.createElement("div");
  element.style.cssText = `display: flex; flex-direction: column; height: ${height}px; width: 640px`;
  return element;
};

const focusedMediaId = () => (document.activeElement as HTMLElement | null)?.dataset.mediaId;

/** The focused row sits wholly inside the list's room. */
const expectFocusedRowInView = (container: HTMLElement) => {
  const list = container.querySelector('[aria-label="Project media"]')!.getBoundingClientRect();
  const row = (document.activeElement as HTMLElement).getBoundingClientRect();
  expect(row.top).toBeGreaterThanOrEqual(list.top - 0.5);
  expect(row.bottom).toBeLessThanOrEqual(list.bottom + 0.5);
};

describe("AssetsList reveal", () => {
  it("scrolls to a clip below rows being added and rows that could not be added", async () => {
    const onRevealed = vi.fn();
    const container = room();
    await using _screen = await render(
      <AssetsList
        {...listProps({
          items: clips(120),
          importing: addingRows(30),
          couldNotAdd: couldNotAddRows(30),
          reveal: { mediaId: "clip-119" },
          onRevealed,
        })}
      />,
      { container, router: false },
    );
    await expect.poll(focusedMediaId).toBe("clip-119");
    expect(onRevealed).toHaveBeenCalledOnce();
    expectFocusedRowInView(container);
  });

  it("scrolls to a clip two rows below the rows in view, though it is already drawn", async () => {
    const container = room();
    await using _screen = await render(
      <AssetsList {...listProps({ items: clips(20), reveal: { mediaId: "clip-9" } })} />,
      { container, router: false },
    );
    await expect.poll(focusedMediaId).toBe("clip-9");
    expectFocusedRowInView(container);
  });

  it("scrolls once the list gets its room, when the clips were loaded before it had any", async () => {
    // An Editor mounting with its project's media already loaded: the list draws before the panel
    // has settled and gives it room.
    using _timers = fakeTimers();
    const container = room(0);
    await using _screen = await render(
      <AssetsList {...listProps({ items: clips(60), reveal: { mediaId: "clip-45" } })} />,
      { container, router: false },
    );
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    container.style.height = "480px";
    await vi.waitFor(() => expect(focusedMediaId()).toBe("clip-45"));
    expectFocusedRowInView(container);
  });

  it("scrolls back to the first clip of a long list", async () => {
    const container = room();
    await using screen = await render(
      <AssetsList {...listProps({ items: clips(40), reveal: { mediaId: "clip-39" } })} />,
      { container, router: false },
    );
    await expect.poll(focusedMediaId).toBe("clip-39");
    const scroller = Array.from(container.querySelectorAll<HTMLElement>("*")).find(
      (element) => element.scrollHeight > element.clientHeight + 1,
    )!;
    // Just past the first row, so it is still drawn but above the room.
    scroller.scrollTop = 60;
    await screen.rerender(
      <AssetsList {...listProps({ items: clips(40), reveal: { mediaId: "clip-0" } })} />,
    );
    await expect.poll(focusedMediaId).toBe("clip-0");
    expectFocusedRowInView(container);
  });

  describe("after giving up", () => {
    /** The list is hidden, so the row cannot take focus; the keyboard is in a field. */
    const renderHidden = async (onRevealed: () => void) => {
      const container = room();
      container.style.display = "none";
      const field = document.createElement("input");
      document.body.append(field);
      field.focus();
      const props = listProps({ items: clips(12), reveal: { mediaId: "clip-5" }, onRevealed });
      const screen = await render(<AssetsList {...props} />, { container, router: false });
      return {
        field,
        [Symbol.asyncDispose]: async () => {
          await screen[Symbol.asyncDispose]();
          field.remove();
        },
        /** Shows the list, waits for the clip's row, then adds a row above it and lets it settle. */
        showThenAddRow: async () => {
          container.style.display = "flex";
          await vi.waitFor(() =>
            expect(
              container.querySelector('[data-media-id="clip-5"]')?.getClientRects().length,
            ).toBeGreaterThan(0),
          );
          await screen.rerender(<AssetsList {...props} couldNotAdd={couldNotAddRows(1)} />);
          for (let step = 0; step < 10; step += 1) {
            await act(async () => {
              vi.advanceTimersByTime(50);
            });
          }
        },
      };
    };

    it("leaves focus alone when the list changes after a key gave up", async () => {
      using _timers = fakeTimers();
      const onRevealed = vi.fn();
      await using list = await renderHidden(onRevealed);
      list.field.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      expect(onRevealed).toHaveBeenCalledOnce();
      await list.showThenAddRow();
      expect(document.activeElement).toBe(list.field);
      expect(onRevealed).toHaveBeenCalledOnce();
    });

    it("leaves focus alone when the list changes after the time limit gave up", async () => {
      using _timers = fakeTimers();
      const onRevealed = vi.fn();
      await using list = await renderHidden(onRevealed);
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(onRevealed).toHaveBeenCalledOnce();
      await list.showThenAddRow();
      expect(document.activeElement).toBe(list.field);
      expect(onRevealed).toHaveBeenCalledOnce();
    });
  });
});
