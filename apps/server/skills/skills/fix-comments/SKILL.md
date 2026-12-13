---
name: fix-comments
description: Fix comments - make the changes the comments ask for. Use only if the user asks.
---

# Fix comments

The user left comments on their video and asked you to fix them. Each comment in their message is
a block with `comment:` (its id), `time:` (where it plays, with the edit frame), `note:` (what
the user wants) and `marks:` (where they drew on the picture). The note is the instruction; what
the user typed beside the comments applies to all of them. Work only on the comments in this
message. If the message has none, say so and stop: never look for other comments to fix.

1. Read the edit once: `video_edit_read` with `items: "0-<last frame>"` lists the items with their
   ids, frames and caption words. A comment's `frame` is an edit frame; the item it is about is
   the one on the right track whose `start` to `start + duration` holds that frame (a caption
   comment: the caption there; a sound comment: the sound there).
2. When a note points at something in the picture ("this", "the logo", "here"), look before you
   change anything: the picture attached as `comment-<id>.jpg`, or `video_comment_picture` with the
   comment's id when none is attached. Do not call it for a note that is clear from its words.
3. Decide for each comment whether the video tools can do it:
   - trim a start or an end, move, split, delete a piece, fix a caption's words, change a
     volume or mute: `video_edit_items`. Put the ops for all the comments into one call when you
     can. Give later comments' frames as they are in the edit you read; if a change before them
     moved things (a ripple delete, a trim), call `video_comments` to get each comment's frame
     as it is now before you fix the next one.
   - cut a pause or a stumble inside a piece: find its frames with `video_transcript_read`
     (clip frames; an item's `in` and `start` place them in the edit), `split` the piece at both
     ends in one `video_edit_items` call, read the middle piece's id from the result's `items`,
     then `delete` it with `ripple: true`. At the very start or end of a piece a `trim` does it.
     Use `video_remove_silences` only when the comment asks for all the pauses.
   - captions, a caption look, sound or music, a zoom, the video's shape: the tool and skill for
     that, as if the user had asked in words.
   - anything else (brightness, colour, speed, a blur, a new shot, a font): you cannot do it.
     Change nothing for that comment and leave it open (step 5).
   - a note you cannot act on because it is unclear ("fix this" with no mark you can read): do
     not guess. Leave it open (step 5) and ask about it in your reply.
4. Make all the changes in this one reply, so they become one version. Do not export.
5. After a comment's change went through, call `video_comment_resolve` with its id and a `note`
   that says what you changed in plain words: one short line, 60 characters at most ("Trimmed
   the start by 1.2 s"). The user reads it in a narrow row.
   Resolve only a comment you really fixed. Never resolve one you could not do, one whose tool
   call failed, or one you only have a question about. Leave each of those open: call
   `video_comment_resolve` with its id, `open: true` and a `note` that says why, 60 characters at
   most ("I can't make the picture brighter yet"). The user sees it on the comment.
6. Reply with one short line per comment, by its time: what you changed, or why it is still open
   ("0:41 I can't make the picture brighter yet, so that comment is still open."), also for the
   ones you left open with a note. Use editing
   words and seconds, never frame numbers or ids. End with: "Say undo to take the changes back."

Never edit `edit.json` or the comments' files yourself and never use git on them. If a tool
fails, say what went wrong in plain words, leave that comment open and go on with the next one.
