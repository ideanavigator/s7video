// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Edit operations: the one way the agent, the timeline (S7V-034) and the transcript (S7V-038)
 * change `edit.json`. Every frame is an integer at the document `fps`.
 */
import * as Schema from "effect/Schema";

import { ProjectId, RunId, ThreadId } from "./baseSchemas.ts";

import {
  EditAudioItem,
  EditCanvas,
  EditCaptionCustom,
  EditCaptionItem,
  EditCaptionWord,
  EditDocument,
  EditDuck,
  EditId,
  EditMarker,
  EditMedia,
  EditMetadata,
  EditOverlayItem,
  EditOverlayTransform,
  EditStyleRef,
  EditTrack,
  EditVideoItem,
  EditZoom,
} from "./edit.ts";

const Frame = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const FrameCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** An item to insert; a missing id is allocated by the service. */
export const EditNewItem = Schema.Union([
  EditVideoItem.mapFields((fields) => ({ ...fields, id: Schema.optionalKey(EditId) })),
  EditCaptionItem.mapFields((fields) => ({ ...fields, id: Schema.optionalKey(EditId) })),
  EditAudioItem.mapFields((fields) => ({ ...fields, id: Schema.optionalKey(EditId) })),
  EditOverlayItem.mapFields((fields) => ({ ...fields, id: Schema.optionalKey(EditId) })),
]);
export type EditNewItem = typeof EditNewItem.Type;

export const EditSourceRange = Schema.Struct({ in: Frame, duration: FrameCount });
export type EditSourceRange = typeof EditSourceRange.Type;

/** Replaces a video track's items with these source ranges of one media, end to end. */
export const SetKeepRangesOp = Schema.TaggedStruct("setKeepRanges", {
  trackId: EditId,
  mediaId: EditId,
  ranges: Schema.Array(EditSourceRange),
  /** Timeline frame of the first range; 0 when missing. */
  start: Schema.optionalKey(Frame),
});

export const EditNewCaption = EditCaptionItem.mapFields((fields) => ({
  ...fields,
  id: Schema.optionalKey(EditId),
}));

/** Replaces every caption on a caption track. */
export const SetCaptionsOp = Schema.TaggedStruct("setCaptions", {
  trackId: EditId,
  captions: Schema.Array(EditNewCaption),
});

export const InsertItemOp = Schema.TaggedStruct("insertItem", {
  trackId: EditId,
  item: EditNewItem,
  /** Pushes later items on the track right by the new item's duration. */
  ripple: Schema.optionalKey(Schema.Boolean),
});

export const MoveItemOp = Schema.TaggedStruct("moveItem", {
  itemId: EditId,
  /** Another track of the same kind; the item's own track when missing. */
  toTrackId: Schema.optionalKey(EditId),
  start: Frame,
});

/** Moves one edge to a timeline frame; the source `in` follows a start-edge trim. */
export const TrimItemOp = Schema.TaggedStruct("trimItem", {
  itemId: EditId,
  edge: Schema.Literals(["start", "end"]),
  frame: Frame,
});

export const SplitItemOp = Schema.TaggedStruct("splitItem", {
  itemId: EditId,
  atFrame: Frame,
  /** Id for the right-hand part; allocated when missing. */
  newItemId: Schema.optionalKey(EditId),
});

export const DeleteItemOp = Schema.TaggedStruct("deleteItem", {
  itemIds: Schema.Array(EditId),
  /** Closes the gap each deleted item leaves on its track. */
  ripple: Schema.Boolean,
});

/** Puts a removed source range of one media back on a video track, merged with what is kept. */
export const RestoreRangeOp = Schema.TaggedStruct("restoreRange", {
  trackId: EditId,
  mediaId: EditId,
  range: EditSourceRange,
});

/** Sets item properties; `null` removes an optional property. */
export const EditItemProps = Schema.Struct({
  gainDb: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  muted: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  zoom: Schema.optionalKey(Schema.NullOr(EditZoom)),
  fadeInFrames: Schema.optionalKey(Schema.NullOr(Frame)),
  fadeOutFrames: Schema.optionalKey(Schema.NullOr(Frame)),
  linkId: Schema.optionalKey(Schema.NullOr(EditId)),
  label: Schema.optionalKey(Schema.NullOr(Schema.String)),
  text: Schema.optionalKey(Schema.String),
  words: Schema.optionalKey(Schema.NullOr(Schema.Array(EditCaptionWord))),
  style: Schema.optionalKey(Schema.NullOr(EditStyleRef)),
  transform: Schema.optionalKey(Schema.NullOr(EditOverlayTransform)),
  opacity: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  metadata: Schema.optionalKey(Schema.NullOr(EditMetadata)),
});
export type EditItemProps = typeof EditItemProps.Type;

export const SetItemPropsOp = Schema.TaggedStruct("setItemProps", {
  itemId: EditId,
  props: EditItemProps,
});

export const AddTrackOp = Schema.TaggedStruct("addTrack", {
  track: EditTrack,
  /** Position in `tracks`; appended when missing. */
  index: Schema.optionalKey(Frame),
});

/** `custom` replaces the track's own colours, size and place (S7V-099); `{}` clears them. */
export const SetCaptionStyleOp = Schema.TaggedStruct("setCaptionStyle", {
  trackId: EditId,
  style: EditStyleRef,
  custom: Schema.optionalKey(EditCaptionCustom),
});

export const EditTrackProps = Schema.Struct({
  role: Schema.optionalKey(Schema.NullOr(Schema.String)),
  label: Schema.optionalKey(Schema.NullOr(Schema.String)),
  muted: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  locked: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  duck: Schema.optionalKey(Schema.NullOr(EditDuck)),
  metadata: Schema.optionalKey(Schema.NullOr(EditMetadata)),
});
export type EditTrackProps = typeof EditTrackProps.Type;

/** Track settings such as music ducking (S7V-036). */
export const SetTrackPropsOp = Schema.TaggedStruct("setTrackProps", {
  trackId: EditId,
  props: EditTrackProps,
});

/** Adds or replaces a media entry (import, S7V-025). */
export const PutMediaOp = Schema.TaggedStruct("putMedia", { media: EditMedia });

/** Removes a media entry no item uses. */
export const RemoveMediaOp = Schema.TaggedStruct("removeMedia", { mediaId: EditId });

export const SetMarkersOp = Schema.TaggedStruct("setMarkers", {
  markers: Schema.Array(EditMarker),
});

/** The output frame size; the first clip placed sets it, and the user can change it on request. */
export const SetCanvasOp = Schema.TaggedStruct("setCanvas", {
  canvas: EditCanvas,
  /**
   * The first clip's own shape. Any other setCanvas marks the canvas as chosen
   * (`metadata.canvasChosen`), so a later first cut never resets it.
   */
  fromClip: Schema.optionalKey(Schema.Boolean),
});

export const EditOp = Schema.Union([
  SetKeepRangesOp,
  SetCaptionsOp,
  InsertItemOp,
  MoveItemOp,
  TrimItemOp,
  SplitItemOp,
  DeleteItemOp,
  RestoreRangeOp,
  SetItemPropsOp,
  AddTrackOp,
  SetCaptionStyleOp,
  SetTrackPropsOp,
  PutMediaOp,
  RemoveMediaOp,
  SetMarkersOp,
  SetCanvasOp,
]);
export type EditOp = typeof EditOp.Type;

export const EditOrigin = Schema.Literals(["agent", "timeline", "transcript", "import"]);
export type EditOrigin = typeof EditOrigin.Type;

export const EditProjectInput = Schema.Struct({ projectId: ProjectId });
export type EditProjectInput = typeof EditProjectInput.Type;

export const EditSnapshot = Schema.Struct({
  revision: Schema.Int,
  document: EditDocument,
  canUndo: Schema.Boolean,
  canRedo: Schema.Boolean,
  /** Set only on the snapshot published when an outside change was refused (S7V-054). */
  notice: Schema.optionalKey(Schema.String),
  /** The current (newest) version's number (S7V-069); absent before the first version. */
  version: Schema.optionalKey(Schema.Int),
  /** Present when the history is big enough to ask about cleaning it up (S7V-050). */
  cleanup: Schema.optionalKey(Schema.Struct({ versions: Schema.Int, bytes: Schema.Int })),
});
export type EditSnapshot = typeof EditSnapshot.Type;

/** Who made a version: the assistant in a chat, the user in the Editor, or a change outside. */
export const EditVersionAuthor = Schema.Literals(["assistant", "you", "outside"]);
export type EditVersionAuthor = typeof EditVersionAuthor.Type;

/** At most this many characters in a version's tag, which is unique in its project. */
export const EDIT_VERSION_TAG_MAX = 40;

/**
 * One numbered version of a project's edit (S7V-069): the edit after one assistant reply that
 * changed it, or after one Editor action. Numbers run v1, v2, … per project and are never reused.
 */
export const EditVersion = Schema.Struct({
  n: Schema.Int,
  /** The edit revision this version was saved at. */
  revision: Schema.Int,
  /** When it was saved (its last change, for a reply with several), epoch milliseconds. */
  at: Schema.Int,
  author: EditVersionAuthor,
  /** The chat and reply that made it, for an assistant version. */
  threadId: Schema.optionalKey(ThreadId),
  runId: Schema.optionalKey(RunId),
  /** One line per change, in order. */
  changes: Schema.Array(Schema.String),
  tag: Schema.optionalKey(Schema.String),
  /** Set when "Make current" made this version from an older one. */
  restoredFrom: Schema.optionalKey(Schema.Int),
  /**
   * The edit's length in frames at the document fps when this version was saved, and just before
   * its first change (S7V-103). Absent on versions saved before these keys existed.
   */
  frames: Schema.optionalKey(Schema.Int),
  framesBefore: Schema.optionalKey(Schema.Int),
  /** The newest version: what the player shows and the next change builds on. */
  current: Schema.Boolean,
});
export type EditVersion = typeof EditVersion.Type;

export const EditVersionsResult = Schema.Struct({ versions: Schema.Array(EditVersion) });
export type EditVersionsResult = typeof EditVersionsResult.Type;

export const EditVersionInput = Schema.Struct({ projectId: ProjectId, n: Schema.Int });
export type EditVersionInput = typeof EditVersionInput.Type;

export const EditVersionGetResult = Schema.Struct({
  version: EditVersion,
  document: EditDocument,
});
export type EditVersionGetResult = typeof EditVersionGetResult.Type;

export const EditVersionTagInput = Schema.Struct({
  projectId: ProjectId,
  n: Schema.Int,
  /** Null clears the tag. */
  tag: Schema.NullOr(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(EDIT_VERSION_TAG_MAX)),
  ),
});
export type EditVersionTagInput = typeof EditVersionTagInput.Type;

export const EditVersionRestoreInput = Schema.Struct({
  projectId: ProjectId,
  n: Schema.Int,
  baseRevision: Schema.Int,
});
export type EditVersionRestoreInput = typeof EditVersionRestoreInput.Type;

/**
 * S7V-050: keep the last 20 versions, or only the current one; tagged and exported versions stay
 * either way. "remove-all" also starts undo again from the current edit.
 */
export const EditHistoryCleanMode = Schema.Literals(["keep-recent", "remove-all"]);
export type EditHistoryCleanMode = typeof EditHistoryCleanMode.Type;

export const EditHistoryCleanInput = Schema.Struct({
  projectId: ProjectId,
  mode: EditHistoryCleanMode,
  /** Removes nothing; reports what the clean would free. */
  dryRun: Schema.optionalKey(Schema.Boolean),
});
export type EditHistoryCleanInput = typeof EditHistoryCleanInput.Type;

export const EditHistoryCleanResult = Schema.Struct({
  /** Numbered versions (S7V-069) removed. */
  removedVersions: Schema.Int,
  /** Undo steps removed. */
  removedSteps: Schema.Int,
  freedBytes: Schema.Int,
});
export type EditHistoryCleanResult = typeof EditHistoryCleanResult.Type;

export const EditApplyInput = Schema.Struct({
  projectId: ProjectId,
  baseRevision: Schema.Int,
  origin: EditOrigin,
  ops: Schema.Array(EditOp),
});
export type EditApplyInput = typeof EditApplyInput.Type;

/** Why an edit request could not run; validation and conflicts have their own errors. */
export class EditUnavailableError extends Schema.TaggedError<EditUnavailableError>()(
  "EditUnavailableError",
  {
    projectId: ProjectId,
    reason: Schema.Literals([
      "unknown-project",
      "not-an-edit-project",
      "unsupported-version",
      "unreadable",
      "write-failed",
      "media-in-tracked-folder",
      "nothing-to-undo",
      "nothing-to-redo",
      "checkpoint-failed",
      "library-conflict",
      "outside-change-refused",
      "unknown-version",
      "tag-taken",
      "current-version",
    ]),
    explanation: Schema.String,
  },
) {
  override get message(): string {
    return this.explanation;
  }
}

/** An op that cannot apply to the current document (a missing item, a split outside it). */
export class EditOpError extends Schema.TaggedError<EditOpError>()("EditOpError", {
  opIndex: Schema.Int,
  op: Schema.String,
  itemId: Schema.NullOr(Schema.String),
  explanation: Schema.String,
}) {
  override get message(): string {
    return this.explanation;
  }
}
