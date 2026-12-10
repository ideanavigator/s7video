// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A review comment as it rides on a chat message (S7V-084): its id among a message's context
 * records, the words on its chip, and the text the assistant reads. Shared by the browser, which
 * makes the record when a message is sent, and the server, which writes the provider prompt.
 */
import type {
  CommentShape,
  ComposerContextId,
  VideoCommentContextRecord,
} from "@t3tools/contracts";

/** How many comments in one message carry their picture (PRD-003 §5.2). */
export const VIDEO_COMMENT_PICTURES_PER_MESSAGE = 10;
/** The chip shows this much of the note; the hover card shows all of it. */
const CHIP_NOTE_CHARS = 40;

type Rational = { readonly num: number; readonly den: number };

/** Inlined from `composerContextReferences.ts` (`toKindScopedComposerContextId`): ids are safe. */
export const videoCommentContextId = (commentId: string) =>
  `video-comment_${commentId}` as ComposerContextId;

/** The picture a message carries for a comment; its name is how the prompt points at it. */
export const videoCommentPictureName = (commentId: string) => `comment-${commentId}.jpg`;

const clock = (wholeSeconds: number) => {
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const seconds = String(wholeSeconds % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
};

/** "0:12.4": the moment to a tenth of a second, which is as close as a person reads a clock. */
export function videoCommentTimecode(frame: number, fps: Rational): string {
  const tenths = Math.floor((frame * fps.den * 10) / fps.num);
  return `${clock(Math.floor(tenths / 10))}.${tenths % 10}`;
}

/** "0:12", as the Comments tab and the player show the moment. */
export const videoCommentClock = (timecode: string) => timecode.replace(/\.\d$/u, "");

/** "0:12 cut this look-away", the words on a comment's chip. */
export function videoCommentChipLabel(timecode: string, note: string): string {
  const oneLine = note.replace(/\s+/gu, " ").trim();
  const short =
    oneLine.length > CHIP_NOTE_CHARS
      ? `${oneLine.slice(0, CHIP_NOTE_CHARS - 1).trimEnd()}…`
      : oneLine;
  return `${videoCommentClock(timecode)} ${short}`.trim();
}

const share = (value: number) => value.toFixed(2);

/** One plain line per mark, in shares of the frame from its top left corner. */
export function describeCommentMarks(shapes: ReadonlyArray<CommentShape>): string[] {
  return shapes.map((shape) => {
    switch (shape._tag) {
      case "box":
        return `box at x ${share(shape.x)}-${share(shape.x + shape.w)}, y ${share(shape.y)}-${share(shape.y + shape.h)}`;
      case "arrow":
        return `arrow from (${share(shape.x1)}, ${share(shape.y1)}) to (${share(shape.x2)}, ${share(shape.y2)})`;
      case "pen": {
        const xs = shape.points.map((point) => point.x);
        const ys = shape.points.map((point) => point.y);
        return `pen line within x ${share(Math.min(...xs))}-${share(Math.max(...xs))}, y ${share(Math.min(...ys))}-${share(Math.max(...ys))}`;
      }
    }
  });
}

const rate = (fps: Rational) => {
  const value = fps.num / fps.den;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
};

/** A field on one line: a line break or control character in it can't start another field. */
const oneLine = (value: string) => value.replace(/[\s\p{Cc}]+/gu, " ").trim();

/**
 * What the assistant reads for one comment. The note is the creator's instruction. Every string
 * a client sends is put on one line here, so nothing in it can pass for another field.
 */
export function formatVideoCommentProviderPayload(record: VideoCommentContextRecord): string {
  const moved =
    record.originalTimecode === undefined
      ? ""
      : `; was ${oneLine(record.originalTimecode)} when it was made`;
  const lines = [
    `comment: ${record.commentId}`,
    `time: ${oneLine(record.timecode)} (frame ${record.timelineFrame} at ${rate(record.fps)} fps${moved})`,
  ];
  if (record.madeOnVersion !== undefined) lines.push(`made on: v${record.madeOnVersion}`);
  lines.push(`note: ${JSON.stringify(oneLine(record.note))}`);
  const marks = record.marks.map(oneLine).filter((mark) => mark.length > 0);
  lines.push(
    marks.length === 0
      ? "marks: none"
      : `marks, as shares of the frame from its top left: ${marks.join("; ")}`,
  );
  lines.push(
    record.stillContextId !== undefined
      ? `picture: attached as "${videoCommentPictureName(record.commentId)}" (the frame with the marks drawn on it)`
      : record.stillRemoved === true
        ? "picture: the user took it out of this message; go on from the note and marks"
        : // S7V-085: the assistant can ask for the frame by the comment's id.
          record.stillLeftOut === true
          ? "picture: not attached to this message; video_comment_picture shows it"
          : "picture: none attached; video_comment_picture shows the frame",
  );
  return lines.join("\n");
}
