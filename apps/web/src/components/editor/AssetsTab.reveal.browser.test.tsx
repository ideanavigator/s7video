// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-152: the clip Search opens is scrolled to by its place in the Media list, which also holds
 * clips being added (S7V-105) and files that could not be added (S7V-106). With the app's CSS,
 * so the list is bounded and draws only the rows near what is in view.
 */
import { type MediaAsset, ProjectId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "../../index.css";

import { render } from "../../../test/render";
import { AssetsList } from "./AssetsTab";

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

describe("AssetsList reveal", () => {
  it("scrolls to a clip below rows that could not be added, and focuses it", async () => {
    const items = Array.from({ length: 120 }, (_, index) => asset(`clip-${index}`));
    const couldNotAdd = Array.from({ length: 60 }, (_, index) => ({
      sourcePath: `/Users/me/Movies/busy-${index}.mp4`,
      label: `busy-${index}.mp4`,
      mode: "reference" as const,
    }));
    const onRevealed = vi.fn();
    const room = document.createElement("div");
    room.style.cssText = "display: flex; flex-direction: column; height: 480px; width: 640px";
    await using screen = await render(
      <AssetsList
        state={{
          _tag: "ready",
          snapshot: {
            projectId: ProjectId.make("project-1"),
            fps: { num: 30, den: 1 },
            items,
            importing: [],
          },
        }}
        couldNotAdd={couldNotAdd}
        reveal={{ mediaId: "clip-119" }}
        onRevealed={onRevealed}
        renderThumbnail={() => <span>thumb</span>}
        canAddFiles={false}
        onDropFiles={vi.fn()}
        onOpen={vi.fn()}
        onRelink={vi.fn()}
        onRemove={vi.fn()}
      />,
      { container: room, router: false },
    );
    await expect
      .poll(() => (document.activeElement as HTMLElement | null)?.dataset.mediaId)
      .toBe("clip-119");
    expect(onRevealed).toHaveBeenCalledOnce();
    // In view, not only focused: a far row is drawn only once the list scrolls to it.
    const list = (
      await screen.getByRole("list", { name: "Project media" }).findElement()
    ).getBoundingClientRect();
    const row = (document.activeElement as HTMLElement).getBoundingClientRect();
    expect(row.top).toBeGreaterThanOrEqual(list.top);
    expect(row.bottom).toBeLessThanOrEqual(list.bottom);
  });
});
