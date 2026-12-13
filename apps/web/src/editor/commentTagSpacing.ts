// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A comment tag deleted in the chat box takes one of its spaces with it (S7V-124). Each tag sits
 * between two spaces; when the text editor deletes a selected tag both would stay, and the next
 * tag or word would start a space in from the line's edge.
 */
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";

const spacingKey = new PluginKey("s7video-comment-tag-spacing");

const isCommentTag = (node: ProseMirrorNode) =>
  node.type.name === "composer-context-reference" && node.attrs.kind === "video-comment";

/** Where each comment tag that a deletion took out was, in the document after `transactions`. */
function deletedTagSpots(transactions: ReadonlyArray<Transaction>): number[] {
  let spots: number[] = [];
  for (const transaction of transactions) {
    if (transaction.getMeta(spacingKey) === true) continue;
    transaction.steps.forEach((step, index) => {
      const map = step.getMap();
      spots = spots.map((spot) => map.map(spot));
      // Only a pure deletion: a whole new prompt from the store replaces the text with content.
      if (!(step instanceof ReplaceStep) || step.slice.size > 0) return;
      let tag = false;
      transaction.docs[index]!.nodesBetween(step.from, step.to, (node) => {
        if (isCommentTag(node)) tag = true;
        return !tag;
      });
      if (tag) spots.push(step.from);
    });
  }
  return spots;
}

/** A space that follows a space or the line's start, right where a tag was deleted. */
function extraSpaceAt(state: EditorState, spot: number): boolean {
  if (spot > state.doc.content.size) return false;
  const $spot = state.doc.resolve(spot);
  const after = $spot.nodeAfter;
  if (after === null || !after.isText || !after.text!.startsWith(" ")) return false;
  const before = $spot.nodeBefore;
  return before === null || (before.isText && /\s$/.test(before.text!));
}

export const CommentTagSpacingExtension = Extension.create({
  name: "s7video-comment-tag-spacing",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: spacingKey,
        appendTransaction(transactions, _previous, state) {
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          const spots = [...new Set(deletedTagSpots(transactions))]
            .filter((spot) => extraSpaceAt(state, spot))
            .toSorted((a, b) => b - a);
          if (spots.length === 0) return null;
          const tidy = state.tr.setMeta(spacingKey, true);
          for (const spot of spots) tidy.delete(spot, spot + 1);
          return tidy;
        },
      }),
    ];
  },
});
