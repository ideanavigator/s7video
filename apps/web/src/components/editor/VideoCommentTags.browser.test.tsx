// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-124: comment tags in the real chat box editor, wired to the draft store as `ChatComposer`
 * wires them: in the order of the video, lined up after a delete, and with any prompt font.
 */
import "~/index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type CommentId,
  type CommentView,
  commentStillPath,
  type ComposerContextRecord,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { createRef, useRef } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { useComposerDraftStore, useComposerThreadDraft } from "../../composerDraftStore";
import { addCommentToChat, removeCommentFromChat } from "../../editor/commentChips";
import { collectInlineContextIds } from "../../lib/composerContextReferences";
import { EMPTY_EXTRA_CONTEXTS, reconcileExtraContextReferences } from "../../lib/extraContexts";
import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "../composerContextPresentation";

const projectId = ProjectId.make("project-tags");
const environmentId = EnvironmentId.make("environment-tags");
const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread-tags"));

const view = (id: string, frame: number, note: string): CommentView => ({
  comment: {
    id: id as CommentId,
    createdAt: 0,
    author: "you",
    note,
    anchor: {
      mediaId: "cam",
      itemId: "a",
      sourceFrame: frame,
      fps: { num: 30, den: 1 },
      timelineFrame: frame,
      copiesAtCreation: [],
    },
    state: "open",
    stillPath: commentStillPath(id as CommentId),
  },
  place: { timelineFrame: frame, itemId: "a" },
});

const store = () => useComposerDraftStore.getState();

/** The chat box as `ChatComposer` runs it: the draft's prompt, its tags, and their records. */
function ChatBox(props: { readonly width: number; readonly font?: string | undefined }) {
  const draft = useComposerThreadDraft(threadRef);
  const extras = draft.extraContexts ?? EMPTY_EXTRA_CONTEXTS;
  const retained = useRef({ extras: new Map<string, ComposerContextRecord>() });
  return (
    <ComposerContextActionsContext
      value={{
        environmentId,
        expandImage: () => {},
        expandVideo: () => {},
        openFile: () => {},
        openMention: () => {},
        openPullRequest: () => {},
        removeExtraContext: (contextId) =>
          store().setExtraContexts(
            threadRef,
            extras.filter((record) => record.contextId !== contextId),
          ),
      }}
    >
      <div
        className="p-4"
        style={
          {
            width: props.width,
            ...(props.font === undefined ? {} : { "--font-composer": props.font }),
          } as never
        }
      >
        <ComposerPromptEditor
          editorRef={createRef<ComposerPromptEditorHandle>()}
          value={draft.prompt}
          cursor={draft.prompt.length}
          richTextEnabled
          contextRecords={composerContextRecordsFromDraft({
            terminalContexts: [],
            extraContexts: extras,
          })}
          skills={[]}
          disabled={false}
          placeholder=""
          onChange={(prompt) => {
            store().setPrompt(threadRef, prompt);
            const next = reconcileExtraContextReferences(
              new Set(collectInlineContextIds(prompt)),
              extras,
              retained.current,
            );
            if (next !== null) store().setExtraContexts(threadRef, next);
          }}
          onPaste={() => {}}
        />
      </div>
    </ComposerContextActionsContext>
  );
}

const prompt = () => store().getComposerDraft(threadRef)?.prompt ?? "";
const emptyDrafts = () =>
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
const tags = () => [...document.querySelectorAll<HTMLElement>(".tiptap [data-video-comment]")];
const tagIds = () => tags().map((tag) => tag.dataset.videoComment);
const lefts = () => tags().map((tag) => tag.getBoundingClientRect().left);
const editor = () => document.querySelector<HTMLElement>(".tiptap")!;

/** Where the first typed word (not a tag's words) starts. */
function firstWord() {
  const walker = document.createTreeWalker(editor(), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.parentElement?.closest("[data-video-comment]")) continue;
    const at = (node.textContent ?? "").search(/\S/);
    if (at === -1) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    return range.getBoundingClientRect();
  }
  throw new Error("no typed word");
}

const lineHeight = () => Number.parseFloat(getComputedStyle(editor()).lineHeight);

/** Three tags, at 0:02, 0:05 and 0:10, and `words` typed after them. */
function threeTags(words: string) {
  for (const [id, frame] of [
    ["c1", 60],
    ["c2", 150],
    ["c3", 300],
  ] as const) {
    addCommentToChat(threadRef, projectId, view(id, frame, `note of ${id}`));
  }
  store().setPrompt(threadRef, `${prompt()}${words}`);
}

// The chat box's width at the two window sizes, with the Editor open beside it.
const SIZES = [
  { viewport: [1440, 900], width: 640 },
  { viewport: [1180, 760], width: 440 },
] as const;
const FONTS = [
  ["the interface font", undefined],
  ["a monospace prompt font", "Menlo, 'Courier New', monospace"],
] as const;
const CASES = SIZES.flatMap((size) =>
  FONTS.map(([fontName, font]) => ({ ...size, fontName, font })),
);

describe("comment tags in the chat box (S7V-124)", () => {
  it("adds a comment back among the other tags in the order of the video; typed words stay last", async () => {
    await page.viewport(1440, 900);
    emptyDrafts();
    const at5 = view("c5", 150, "too loud here");
    for (const entry of [view("c2", 60, "cut the pause"), at5, view("c10", 300, "crop it")]) {
      addCommentToChat(threadRef, projectId, entry);
    }
    store().setPrompt(threadRef, `${prompt()}fix`);
    await using _screen = await render(<ChatBox width={640} />, { router: false });
    await expect.poll(tagIds).toEqual(["c2", "c5", "c10"]);

    // Taken out from its row, then added back from it.
    await act(() => removeCommentFromChat(threadRef, "c5"));
    await expect.poll(tagIds).toEqual(["c2", "c10"]);
    await act(() => addCommentToChat(threadRef, projectId, at5));
    await expect.poll(tagIds).toEqual(["c2", "c5", "c10"]);
    expect(prompt()).toMatch(/video-comment_c10\) fix$/);

    // A new comment earlier than all of them goes first.
    await act(() => addCommentToChat(threadRef, projectId, view("c1", 30, "start sooner")));
    await expect.poll(tagIds).toEqual(["c1", "c2", "c5", "c10"]);
    expect(prompt()).toMatch(/fix$/);
    const edge = lefts()[0]!;
    for (const left of lefts()) expect(left).toBeCloseTo(edge, 0);
  });

  it.each(CASES)(
    "lines up the next tag after the middle one is deleted with Backspace ($viewport, $fontName)",
    async ({ viewport, width, font }) => {
      await page.viewport(viewport[0], viewport[1]);
      emptyDrafts();
      threeTags("fix");
      await using _screen = await render(<ChatBox width={width} font={font} />, {
        router: false,
      });
      await expect.poll(tagIds).toEqual(["c1", "c2", "c3"]);

      await userEvent.click(tags()[1]!);
      await userEvent.keyboard("{Backspace}");
      await expect.poll(tagIds).toEqual(["c1", "c3"]);
      expect(prompt()).not.toContain("  ");
      expect(store().getComposerDraft(threadRef)?.extraContexts).toHaveLength(2);
      const [first, next] = lefts();
      expect(Math.abs(next! - first!)).toBeLessThanOrEqual(1);
      expect(Math.abs(firstWord().left - first!)).toBeLessThanOrEqual(1);
    },
  );

  it("takes the first tag's space with it too, so the next starts at the edge", async () => {
    await page.viewport(1180, 760);
    emptyDrafts();
    addCommentToChat(threadRef, projectId, view("c1", 60, "first"));
    addCommentToChat(threadRef, projectId, view("c2", 150, "second"));
    await using _screen = await render(<ChatBox width={440} />, { router: false });
    await expect.poll(tagIds).toEqual(["c1", "c2"]);
    const edge = lefts()[0]!;
    await userEvent.click(tags()[0]!);
    await userEvent.keyboard("{Backspace}");
    await expect.poll(tagIds).toEqual(["c2"]);
    expect(prompt().startsWith(" ")).toBe(false);
    expect(Math.abs(lefts()[0]! - edge)).toBeLessThanOrEqual(1);
  });

  it.each(CASES)(
    "keeps one tag per line, no blank line, and typed words at the edge ($viewport, $fontName)",
    async ({ viewport, width, font }) => {
      await page.viewport(viewport[0], viewport[1]);
      emptyDrafts();
      threeTags("fix this");
      await using _screen = await render(<ChatBox width={width} font={font} />, {
        router: false,
      });
      await expect.poll(tagIds).toEqual(["c1", "c2", "c3"]);
      if (font !== undefined) expect(getComputedStyle(editor()).fontFamily).toContain("Menlo");
      const boxes = tags().map((tag) => tag.getBoundingClientRect());
      const edge = boxes[0]!.left;
      const line = lineHeight();
      expect(line).toBeGreaterThan(10);
      // One line each, with no blank line between two tags or before the words.
      for (const [index, box] of boxes.entries()) {
        expect(box.left).toBeCloseTo(edge, 0);
        expect(box.top - boxes[0]!.top).toBeCloseTo(index * line, 0);
      }
      const word = firstWord();
      expect(word.top - boxes.at(-1)!.top).toBeLessThan(line * 1.5);
      expect(Math.abs(word.left - edge)).toBeLessThanOrEqual(1);
    },
  );
});
