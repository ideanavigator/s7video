// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A composer draft's `extraContexts` (S7V-084): finished context records a feature puts in the
 * chat box, carried as they are through send, restore, the stash and the queued-message edit.
 * Like every chip, a record stays in the draft only while the prompt holds its reference.
 */
import { ComposerContextRecord } from "@t3tools/contracts";
import {
  formatComposerContextReference,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";

import {
  appendInlineContextReference,
  collectInlineContextIds,
  type ComposerContextReference,
  ensureInlineContextReferences,
  insertInlineContextReference,
  removeInlineContextReference,
} from "./composerContextReferences";

const isRecord = Schema.is(ComposerContextRecord);

/** What a persisted draft held, less anything that is not a record any more. */
export function normalizeExtraContexts(value: unknown): ComposerContextRecord[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((entry): entry is ComposerContextRecord => {
    if (!isRecord(entry) || seen.has(entry.contextId)) return false;
    seen.add(entry.contextId);
    return true;
  });
}

export const extraContextReference = (record: ComposerContextRecord): ComposerContextReference => ({
  kind: record.kind,
  contextId: record.contextId,
  label: record.label,
});

interface DraftWithExtras {
  readonly prompt: string;
  readonly extraContexts?: ReadonlyArray<ComposerContextRecord> | undefined;
}

/** The prompt with each record's reference showing the record's current label. */
function withCurrentLabels(prompt: string, records: ReadonlyArray<ComposerContextRecord>): string {
  const byId = new Map(records.map((record) => [record.contextId as string, record]));
  return replaceComposerContextReferences(prompt, (occurrence) => {
    const record = byId.get(occurrence.contextId);
    return record === undefined || record.label === occurrence.label
      ? occurrence.source
      : formatComposerContextReference(record);
  });
}

/**
 * Where a new record's reference goes in the prompt, as an index, given the records the draft
 * holds; null puts it at the end (S7V-124).
 */
export type ExtraContextPlacement = (
  prompt: string,
  record: ComposerContextRecord,
  held: ReadonlyArray<ComposerContextRecord>,
) => number | null;

function placeReferences(
  prompt: string,
  records: ReadonlyArray<ComposerContextRecord>,
  held: ReadonlyArray<ComposerContextRecord>,
  place: ExtraContextPlacement,
): string {
  const referenced = new Set(collectInlineContextIds(prompt));
  let result = prompt;
  for (const record of records) {
    if (referenced.has(record.contextId)) continue;
    referenced.add(record.contextId);
    const at = place(result, record, held);
    const reference = extraContextReference(record);
    result =
      at === null
        ? appendInlineContextReference(result, reference)
        : insertInlineContextReference(result, at, reference).prompt;
  }
  return result;
}

/**
 * Adds records the draft does not hold yet and replaces the ones it does, each with its
 * reference in the prompt: at the end, or where `placeReference` says. `appendReference: false`
 * is for an editor that placed the references itself.
 */
export function addExtraContexts<Draft extends DraftWithExtras>(
  draft: Draft,
  records: ReadonlyArray<ComposerContextRecord>,
  options?: {
    readonly appendReference?: boolean | undefined;
    readonly placeReference?: ExtraContextPlacement | undefined;
  },
): Draft {
  if (records.length === 0) return draft;
  const incoming = new Map(records.map((record) => [record.contextId, record]));
  const kept = (draft.extraContexts ?? []).filter((record) => !incoming.has(record.contextId));
  const extraContexts = [...kept, ...incoming.values()];
  const prompt = withCurrentLabels(draft.prompt, extraContexts);
  const place = options?.placeReference;
  return {
    ...draft,
    prompt:
      options?.appendReference === false
        ? prompt
        : place === undefined
          ? ensureInlineContextReferences(prompt, [...incoming.values()].map(extraContextReference))
          : placeReferences(prompt, [...incoming.values()], extraContexts, place),
    extraContexts,
  };
}

/** Makes `records` the draft's extra contexts: dropped ones lose their reference too. */
export function setExtraContexts<Draft extends DraftWithExtras>(
  draft: Draft,
  records: ReadonlyArray<ComposerContextRecord>,
): Draft {
  const extraContexts = normalizeExtraContexts([...records]);
  const kept = new Set<string>(extraContexts.map((record) => record.contextId));
  let prompt = draft.prompt;
  for (const previous of draft.extraContexts ?? []) {
    if (!kept.has(previous.contextId)) {
      prompt = removeInlineContextReference(prompt, previous.contextId).prompt;
    }
  }
  prompt = ensureInlineContextReferences(
    withCurrentLabels(prompt, extraContexts),
    extraContexts.map(extraContextReference),
  );
  const { extraContexts: _previous, ...rest } = draft;
  return (
    extraContexts.length === 0 ? { ...rest, prompt } : { ...rest, prompt, extraContexts }
  ) as Draft;
}

/**
 * Keeps the records in step with the prompt after an edit: a record whose reference left the
 * prompt is set aside in `retained.extras`, and one whose reference came back (undo) returns.
 * Null when nothing changed.
 */
export function reconcileExtraContextReferences(
  referenced: ReadonlySet<string>,
  records: ReadonlyArray<ComposerContextRecord>,
  retained: { readonly extras: Map<string, ComposerContextRecord> },
): ComposerContextRecord[] | null {
  const live = new Set<string>(records.map((record) => record.contextId));
  const restored = [...referenced].flatMap((contextId) => {
    if (live.has(contextId)) return [];
    const record = retained.extras.get(contextId);
    return record === undefined ? [] : [record];
  });
  const kept = records.filter((record) => referenced.has(record.contextId));
  for (const record of records) {
    if (!referenced.has(record.contextId)) retained.extras.set(record.contextId, record);
  }
  return kept.length === records.length && restored.length === 0 ? null : [...kept, ...restored];
}

export const EMPTY_EXTRA_CONTEXTS: ReadonlyArray<ComposerContextRecord> = Object.freeze([]);

/** A record from a sent message or the stash, as a draft holds it: without what a send bound. */
export function draftExtraContext(record: ComposerContextRecord): ComposerContextRecord {
  if (record.kind !== "video-comment" || !("commentId" in record)) return record;
  const {
    stillContextId: _still,
    stillLeftOut: _leftOut,
    stillRemoved: _removed,
    ...draft
  } = record;
  return draft;
}

/**
 * A message's records after an edit took attachments out of it (a queued message): a comment
 * whose picture is no longer among them says so, instead of naming a file that is not there.
 */
export function unbindMissingCommentPictures(
  records: ReadonlyArray<ComposerContextRecord>,
): ComposerContextRecord[] {
  const images = new Set<string>(
    records.filter((record) => record.kind === "image").map((record) => record.contextId),
  );
  return records.map((record) => {
    if (record.kind !== "video-comment" || !("commentId" in record)) return record;
    if (record.stillContextId === undefined || images.has(record.stillContextId)) return record;
    const { stillContextId: _still, ...unbound } = record;
    return { ...unbound, stillLeftOut: true, stillRemoved: true };
  });
}
