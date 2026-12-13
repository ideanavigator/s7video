import { describe, expect, it } from "vite-plus/test";
import { MessageId } from "@t3tools/contracts";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";

import { deriveTimelineMinimapItems, resolveTimelineMinimapPreview } from "./timelineMinimapItems";

describe("deriveTimelineMinimapItems", () => {
  it.each(["", "Ultrathink:\n"])(
    "omits bootstrap text from the minimap label and tooltip (%j)",
    (prefix) => {
      const at = "2026-10-01T00:00:00Z";
      const items = deriveTimelineMinimapItems([
        {
          kind: "message",
          id: "image-only",
          createdAt: at,
          showAssistantMeta: false,
          showAssistantTimestamp: false,
          showAssistantCopyButton: false,
          assistantCopyStreaming: false,
          message: {
            id: MessageId.make("image-only"),
            role: "user",
            text: prefix + ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
            runId: null,
            streaming: false,
            createdAt: at,
            updatedAt: at,
          },
        },
      ]);
      expect(items).toEqual([{ id: "image-only", rowIndex: 0, userText: "", assistantText: null }]);
      expect(resolveTimelineMinimapPreview(items[0]!)?.userText).toBeNull();
    },
  );

  // s7video (S7V-084): a review message is mostly comment tags.
  it("shows a tag as its words, not as link markup", () => {
    const at = "2026-10-01T00:00:00Z";
    const items = deriveTimelineMinimapItems([
      {
        kind: "message",
        id: "review",
        createdAt: at,
        showAssistantMeta: false,
        showAssistantTimestamp: false,
        showAssistantCopyButton: false,
        assistantCopyStreaming: false,
        message: {
          id: MessageId.make("review"),
          role: "user",
          text: "[0:11 cut this look-away](t3-context://v1/video-comment/video-comment_18f2) [0:03 make this caption bigger](t3-context://v1/video-comment/video-comment_2a) \nfix these",
          runId: null,
          streaming: false,
          createdAt: at,
          updatedAt: at,
        },
      },
    ]);
    expect(resolveTimelineMinimapPreview(items[0]!)?.userText).toBe(
      "0:11 cut this look-away 0:03 make this caption bigger fix these",
    );
  });

  // s7video (S7V-124): a hand-typed link inside another leaves no markup behind.
  it("shows a nested or broken context link as words, with no markup or brackets", () => {
    const at = "2026-10-01T00:00:00Z";
    const items = deriveTimelineMinimapItems([
      {
        kind: "message",
        id: "nested",
        createdAt: at,
        showAssistantMeta: false,
        showAssistantTimestamp: false,
        showAssistantCopyButton: false,
        assistantCopyStreaming: false,
        message: {
          id: MessageId.make("nested"),
          role: "user",
          text: "[outer [0:02 cut](t3-context://v1/video-comment/video-comment_a) more](t3-context://v1/video-comment/video-comment_b) and [x](t3-context://v1/Bad Kind/y) fix",
          runId: null,
          streaming: false,
          createdAt: at,
          updatedAt: at,
        },
      },
    ]);
    const label = resolveTimelineMinimapPreview(items[0]!)?.userText;
    expect(label).toBe("outer 0:02 cut more and x fix");
    expect(label).not.toMatch(/t3-context|[[\]()]/);
  });
});

describe("resolveTimelineMinimapPreview", () => {
  it("previews a thread autolink as prose, not its URL", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText:
        "Started <t3-thread://v2/env-1/thread-1> and [Fix CI](t3-thread://v2/env-1/t2).",
    });
    expect(preview?.assistantText).toBe("Started a thread and Fix CI.");
  });
});
