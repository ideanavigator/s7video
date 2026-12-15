<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# Review comments

Comments on the edit (PRD-003, S7V-081) are stored per project and are **not part of the edit**.
The code is `apps/server/src/comments/CommentService.ts` (store, RPC behaviour),
`packages/shared/src/commentAnchors.ts` (where a comment plays) and
`packages/contracts/src/comments.ts`.

## Outside the edit, its versions and git

```
.s7comments/
  .gitignore       "*": the folder ignores itself in any project
  comments.json    format "s7comments", version 1: revision, comments
  stills/<id>.png  a comment's annotated picture
  comments.json.bad-<epoch-ms>   a damaged file that was put aside
```

- Nothing here is in `edit.json`, `.s7history/` or a git checkpoint. Adding, changing or resolving
  a comment makes no version and no undo step, and restoring a version never changes a comment.
- `edit.json`'s `markers` are not used for comments: they are timeline frames, they don't follow
  cuts, and every change to them makes a version.
- The service writes `.s7comments/.gitignore` itself, because `EditProjectLayout.ensure` never
  rewrites a project's existing root `.gitignore`.
- The folder is made on the first saved comment. Reading makes nothing.

## A comment never moves; its place is worked out on read

A comment stores an **anchor**: the clip, the first-track item under the playhead, and the source
frame that item showed (in the edit's frames, like `item.in`, with the edit's rate). The list RPCs
resolve every anchor against the current edit, so a comment follows cuts, undo and Make main with
no write. `resolveCommentAnchor` gives the timeline frame, or `cut`:

1. the item the comment was made on, while it still shows the frame;
2. else another first-track item of the same clip that shows the frame and is **not** in
   `anchor.copiesAtCreation`: the longest, then the earliest;
3. else `cut`. A clip that left the project, or an item moved off the first video track, is `cut`.

`copiesAtCreation` lists the other items that already showed the frame when the comment was made
(a repeated hook). Without it, deleting the commented copy would move the comment to the other
copy. Two limits follow from working with item ids only:

- Item ids are reused (`allocateId`, `layRanges`). A reused id on another clip is harmless, because
  only items of the anchor's clip are looked at.
- After the commented copy is gone, a **new** piece split off another copy can pick the comment
  up, and a re-lay (`setKeepRanges`) that gives the surviving range the other copy's id reports
  `cut`. Both need a repeated clip plus a delete and a split or re-lay.

Only the first video track counts, as in the player and the export.

## "Cut in vN"

The label is computed, never stored. For comments that are cut now, the service scans the saved
versions newest first (`EditDocumentService.withVersionEdits`) and stops at the newest one that
still shows the moment; the version after it is the label. Versions older than the comment's own
are not read. If no saved version shows the moment (the history was cleaned), there is no number.
Each version's placements are cached by its object id, which never changes: 100 cut comments over
200 versions took about 120 ms the first time and 4 ms after (2026-12-09).

## Locks and outside changes

- The service has its own lock per project root. The order is always comments, then edit; nothing
  in the edit service calls the comment service.
- `comments.json` has a `revision` that goes up with every saved change. Comment writes take no
  base revision (two comments made at once both stay); `comments.create` takes the **edit's**
  revision, because its timeline frame only means something in the edit the client was showing.
- Every call re-reads the file and compares its text with what the service last saw, so a hand
  edit is picked up and checked. A file that isn't valid is renamed to `comments.json.bad-<time>`,
  the list starts empty, and snapshots carry a `warning` until the next saved comment. The warning
  is read off the folder (a `.bad-` file and no `comments.json`), so it survives a restart. A file
  written by a newer app (`version` above 1) is refused and left untouched.
- A comment's `stillPath` can only be `.s7comments/stills/<its own id>.png` (`commentStillPath`).
  Anything else makes the file invalid, so a hand-written path is never read or sent to a provider.
- Removing a comment deletes its picture only after the list is saved without it.
- `projects.writeFile` refuses any path with a `.s7comments` segment, as it does `.s7history`
  (S7V-077). The agent's own shell and file tools are not path-checked, so the checks on read are
  the real guard; the agent is meant to change comments only through its comment tools (S7V-085).

## The picture

- **It arrives with the comment.** `comments.create` takes `stillPng`: the frame from
  `edit.frameStill` ([one frame of the edit](edit-frame.md)) with the marks burned in by the
  browser. The service keeps it as `.s7comments/stills/<id>.png` and sets `stillPath` with
  `commentStillPath(id)`. The file is written before the list names it and removed again when the
  list can't be saved, so a listed picture always exists.
- **A comment never waits on its picture.** Bytes that are not a PNG, are over 4 MB or can't be
  written are left out, and the comment is saved with no `stillPath`. The Editor does the same
  from its side: the frame is asked for once per attempt, and a slow or failed one (far into an
  MPEG-TS or MPEG-PS clip whose timestamps jump, `edit.frame` reads from the start and can take
  25 s and then fail, holding the render slot) saves the note alone and says so. Nothing retries in a loop.
- **`comments.still` reads it back** as base64, from the real path with `openMediaFile` (no link
  followed) and only if it is a PNG; otherwise `no-picture`. The path comes from the id, never
  from the stored text.
- **One colour, the same in both themes, over a dark edge.** The marks are drawn in their own
  brand token, `comment.mark` in `themes/s7video-*.json` (`--comment-mark`, S7V-123), today the
  same orange as `--warning` in both themes. A token of its own means a theme that changes
  "warning" does not recolour marks, and a saved picture does not depend on the theme that made
  it. Orange alone is about 2:1 on white and less on yellow, so each mark is
  first stroked wider in 60% black (`MARK_EDGE_COLOUR`, `markEdgeWidth`), on screen and in the
  picture alike. Shapes are stored as shares of the frame; one SVG path per mark draws it on
  screen and into the picture (`apps/web/src/editor/commentMarks.ts`). Golden
  `comment-still-burn-in` pins the burn-in, over the whole picture and inside each mark's own box:
  a thin stroke is too small a share of the picture for the whole-picture mean to miss it.

## In the Editor

- **Comment mode is the Editor's own state**, not a route or a store: the player is paused through
  `requestPlayerPause`, which also gives the frame it stopped on, and stays frozen (its controls
  and the timeline are `inert`) until the comment is saved or left. The note field sits outside the
  player's `role=group`, so Space types a space.
- **The picture gets the room.** The tabs, the notices and the export row are hidden, the timeline
  drops to its ruler and video row without saving its height, and for a picture that already fills
  the panel's width the panel is maximized and restored afterwards (only when comment mode did it).
  `maximized` is kept per chat, so the Editor remembers which chat it widened and gives the room
  back when the comment ends, is hidden, or the Editor closes or moves to another chat.
- **Focus is part of the feature.** The chat types any plain key pressed outside
  `[data-editor-keys]` into its input, so every control that goes away must hand focus on inside
  the Editor: a tool picked with the mouse and a finished mark give it to the note; saving or
  leaving gives it to the player's group (Space plays, C comments again); a row action gives it to
  the row, and a delete to the next row or the empty line.
- **The server works out the anchor.** The client sends the timeline frame and the edit revision
  it was showing. An `edit-changed` refusal re-reads the frame once in the new edit and keeps the
  note and marks. A frame in a gap is refused with `no-clip`; the Editor applies the same rule
  (`commentAnchorAt`) at C, so the creator is told before drawing, and the store's refusal is only
  the fallback.
- **A save answers only its own comment.** Each comment being written has a number; a save that
  comes back after its comment was left changes nothing (no picture load, no second close). A
  comment the store had already made by then stays in the list.
- **Pins are buttons beside the ruler's slider, never inside it** (`TimelinePins.tsx`). The
  timeline controller's native pointer and key listeners skip `[data-timeline-pin]`, because a
  React `stopPropagation` would come too late to stop a scrub. Dismissed and cut comments have no
  pin, and no pin shows while an older version or a clip plays. Pins are in timeline order, so the
  arrow keys walk the ruler; comments on one frame sit 5 px apart with a shared tooltip.
- **The speech model's notice folds for the tabs.** When that notice alone would leave the tabs no
  row (a new project at 1180x760), it becomes an icon button beside Comment that opens the same
  download dialog (`SpeechModelPrompt`'s `foldInto`). With any other notice up, S7V-101's rules
  for notices apply unchanged.
- **The tab's count** is the comments that are open or sent and still play somewhere.

## In the chat

- **A tag is a record in the draft, not a copy of the comment.** Saving a comment adds a
  `video-comment` record to the `extraContexts` of the draft of the chat the Editor belongs to
  (`threadRef`, never the composer's own draft target, which switches while a queued message is
  edited). It is appended without asking the chat box for its caret, so focus stays in the Editor.
  The Editor keeps the tags in step with the list: a changed note or a moved moment shows on the
  tag, and a comment that is cut, sent, closed or deleted loses its tag (`syncCommentTags`).
- **Nothing is read for a provider until a send.** `useCommentChipSend` runs inside the send the
  creator started. It reads the list once more (`comments.list`), rebuilds every tagged comment's
  record from it, drops the ones that can no longer be sent, and only then reads pictures. With no
  comment tag in the draft the send has no extra `await`.
- **A list that can't be read stops the send.** A tag may be of a comment that was cut, dismissed
  or deleted since the Editor last synced, so nothing goes out as the tag last showed it: the
  creator gets "Couldn't check your comments" and the draft stays as it was.
- **Tags alone are a message.** A draft with a comment tag and no words can be sent, by the button
  and by Enter alike (`deriveComposerSendState`'s `extraContextCount`).
- **A tag has its line.** In the chat box the tag's wrapper fills the line but for `1ch`, room for
  the one space that follows every tag in any prompt font, monospace included (`index.css`); in a
  sent message the tag's own outer span does. A block would turn the space between two tags into
  a blank line. Only the tag's words are pressed, not the line. Tags in the chat box are no Tab
  stops; a click selects one for Backspace, the arrow keys reach one as text, and the Comments
  rows have the named actions. The text editor deletes a selected tag but not the spaces around
  it, so `CommentTagSpacingExtension` (`editor/commentTagSpacing.ts`) drops the space after it
  when a space or the line's start is before it; otherwise the next line starts a space in.
- **Tags go in the order of the video.** A new comment, or one added back from its row, goes
  before the first comment tag whose moment plays later, else right after the last tag
  (`commentTagPlace`, through `addExtraContexts`' `placeReference`). Typed words stay where they
  are, and a message with no tag gets it at the end. A tag whose comment later moves keeps its
  place; the pictures follow the order of the tags in the message.
- **The picture is made, not passed on.** The store checks only a saved picture's PNG signature.
  The browser decodes the bytes from `comments.still` and draws them again as a JPEG, 960 px on
  the long side (`commentPicture.ts`); bytes that do not decode, a side over 8192 px or a result
  over 1 MB give no picture. It rides as an ordinary image attachment named `comment-<id>.jpg`,
  and the comment's text names that file. The first ten comments in a message, in the order of
  their tags, get one. A message's own media hides only the images a `video-comment` record
  points at through `stillContextId`, never an image by its name.
- **Pictures go to Claude and Codex only.** An ACP agent that did not negotiate image prompts
  refuses the whole turn (`provider-acp`), and the page cannot see that negotiation, so Antigravity
  and registry agents get every comment as text. A message sent to several models shares one
  attachment list, so it carries pictures only when every model's provider takes them.
- **The text the assistant reads is one field per line.** The schema refuses a `timecode` that is
  not a clock time and a mark with a control character, and the formatter puts every string of the
  record on one line as well, so a record that got past the schema still can't write a `note:` or
  `picture:` line of its own.
- **Editing a queued message never adds a picture.** The edit keeps the message's records; when
  the creator takes a comment's picture out of it, that comment's record loses `stillContextId`
  and gets `stillLeftOut` and `stillRemoved` (`unbindMissingCommentPictures`), so the text stops
  naming the file. `stillLeftOut` alone means the send had no room for the picture (past the
  tenth, a text-only provider); `stillRemoved` is the creator's own act, which the assistant's
  picture tool respects ([below](#the-assistants-tools)). A message from before S7V-085 has no
  `stillRemoved` and is read as "left out for room".
- **Sent means a provider accepted the message.** `ProviderTurnStartService` wraps the session's
  `startTurn`, and `ProviderTurnControlService` follows `steerTurn`; both offer the message to
  `SentComments` only after success. A queued message reports when its own turn starts, and a
  refused start reports nothing. The comment store sits above the orchestration in the layers, so
  `SentCommentsReactor` reads that queue and calls `markSent`; only records the message's text
  still tags count. The orchestration reads the service with `Effect.serviceOption`.
- **The sent mark is best-effort.** The accepted message waits in an in-memory queue, and a
  failed `markSent` is only logged (ids, never the note). A server stop between the provider
  accepting the turn and the reactor running, or a store error (a locked, damaged or newer
  `comments.json`), leaves the comment `open` although the assistant has it. The creator sees
  "Not sent" and can add it to chat again; sending it again marks it, and nothing is duplicated
  in the store. So `sent` means "known to be delivered", and a delivered comment may still be
  `open`: the assistant's comment tools read the chat's messages for that case
  ([below](#the-assistants-tools)).
- **Both sides must be given the one `SentComments.layer` value** (`server.ts`, and
  `SentCommentsReactor.layerWithStore`). A layer build makes it once, which is what gives the
  orchestration and the reactor the same queue; a fresh or wrapped copy on either side leaves
  every comment `open`. `SentComments.test.ts` builds the two sides this way.
- **A queued comment is still `open` in the store.** The Comments tab reads the chat's queued
  messages and shows such a comment as "Waiting to send", without Edit or Add to chat.
- **An older client drops the record.** `UnknownContextRecord` needs a `payload`, so a client from
  before this kind keeps the message and its text and shows the tag as unavailable.

## The assistant's tools

Three video tools (S7V-085) call `apps/server/src/comments/AgentComments.ts` and nothing else:
`video_comments` (list), `video_comment_picture` (one comment's picture) and
`video_comment_resolve`. The first two read and work in plan mode; resolve refuses plan mode.
With `open: true` (S7V-123) resolve instead leaves the comment `sent` with a `leftOpen` record:
the assistant's one-line reason and the reply that gave it. It passes the same checks as a
resolve. The comment still counts as waiting. The creator's reopen (the one way a `sent`
comment can be reopened; a plain `sent` one is refused), a resolve, a dismiss, or a send in a
message other than the one it was last sent in removes the record.

- **Only what the creator sent, and only in the calling chat.** A comment that was never sent in
  the chat whose assistant calls, or was dismissed, is not listed, shown or resolved, and the
  refusal says so. A comment sent in chat A is as good as unsent to chat B's assistant, whatever
  its provider, until the creator sends it there too. The calling chat comes from the server's
  MCP scope, never from the agent. The store's file is still readable by an agent's own shell
  (see "Locks and outside changes"); the tools are the supported way.
- **"Sent here" is the store's mark naming this chat, or the chat's own messages.** The mark
  (`sent.threadId`) is best-effort and holds only the last chat a comment went to, so a comment
  also counts when a user message of the calling chat tags it and the provider took that message.
  Resolving a comment the store still lists as `open` first marks it sent in that message. The
  chat's messages are read only when some comment is not already marked for it, or was reopened.
- **A comment sent in two chats is both chats'.** That needs no second mark: `markSent` only
  marks an `open` comment (or a `sent` one left open, sent again), so the mark names one chat and
  the other chat is found through its own message. In the app this happens when a comment waits in chat A's queue while chat B sends it.
- **"The provider took the message"** means its run is past `queued` and `starting` and has a
  start time. A run that ended `failed`, `cancelled` or `rolled_back` counts only with an
  assistant message or a provider turn of its own that had settled by the time the run ended
  (its `completedAt` is not later than the run's): a start the provider refused is written
  `running` first and ends `failed` with its start time kept, and a refused start delivered
  nothing (S7V-084's rule). Claude announces its turn just before it queues the message, so a
  start that fails between the two ends the run with that turn still `running`. The next start in
  that chat then settles the turn `interrupted` (`ProviderTurnStartService`), but later than the
  run's end, so it still does not count (`runsTheProviderTook`, S7V-124). A provider failure that
  settles the turn as the run ends, a failed event ingestion and restart recovery all write the
  turn's end no later than the run's, so those runs count. A turn that settles only after its run
  ended reads as not delivered; the store's sent mark still covers the comment.
- **A reopened comment must be sent again.** Reopening stamps `reopenedAt`; a message from before
  it no longer counts, and neither does a sent mark older than it or made by such a message. A
  message queued before the reopen is marked when its turn starts, after it, but it carried the
  comment as it was (S7V-120). So the assistant cannot tick off again what the creator just
  reopened, and a reopened comment the creator changed, then resolved by hand or left waiting
  while that older queued message started, is not listed with its new note or shown with its new
  picture. The Comments tab still shows that comment as sent. One exception remains: Steer on
  that queued message rewrites it under the same id with the time of the Steer
  (`appendSteeringMessage`), so the message counts as newer than the reopen and the new note is
  listed. Both gaps wait on the message's queue time reaching the comment code.
- **A resolution names the reply, not a version.** It stores `{threadId, runId}`. "Fixed in vN" is
  looked up on every read (`CommentView.fixedInVersion`): the newest version that reply made. The
  edit's newest version would be wrong when the reply changed nothing, when the creator edited
  while it ran, and when it resolved before it fixed. With no version from that reply, or for a
  comment resolved by hand, the tab says "Resolved".
- **The number names the version that held the fix, not what Main holds now.** It stays after an
  undo or a Make main of an older version, although Main no longer has the fix; Reopen is how the
  creator says so. A history clean-up that removes the version leaves "Resolved". If the reply
  itself undoes after fixing (`video_undo`), the number is the undo's version, the reply's
  newest.
- **The picture is found by the comment's id.** The agent names no file. A saved picture is sent
  as it is stored (PNG, 960 px), after `soundPngSize` has checked every chunk's CRC and inflated
  the pixel data: the store checks only the signature, and a picture a provider cannot decode
  fails the whole reply. A comment with no sound picture gets its frame drawn through
  [`edit.frame`](edit-frame.md) at the moment it plays now, and the result says the marks are not
  on it. That is one attempt: far into an MPEG-TS or MPEG-PS clip whose timestamps jump it can
  take 25 s and fail, and the failure tells the assistant to go on from the note.
- **The tool serves pictures the message went without, but not one the creator removed.** A
  picture past the tenth comment, or for an assistant that takes no pictures with a message, can
  be fetched. When the newest message of the calling chat that carried the comment has
  `stillRemoved` on its record, the tool refuses and draws no frame in its place; sending the
  comment again with its picture lifts that. The flag is read from that message even when it is
  older than a reopen, for a mark whose own message the chat's records don't hold (S7V-120). When
  the chat's messages can't be read, the tool refuses every picture rather than guess, and a
  comment the store's mark doesn't name for this chat gets "can't tell" rather than "not sent";
  listing and resolving fall back on the store's mark.
  `video_frame` can still show the bare frame of any moment: only the saved picture with the marks
  is held back.
- **The picture reaches the model as MCP image content**, through the same registration as
  `video_frame`. Claude Code and Codex are the MCP clients and pass it on themselves. Antigravity
  and ACP agents get the same tools; whether their model sees an image from a tool depends on the
  agent, and the text beside it (the marks in words) always arrives.

`/fix-comments` and `/review-comments` are built-in skills (`apps/server/skills/skills/`). They
are user-triggered like the others: the listing says "Use only if the user asks", and the bodies
tell the assistant to work only on the comments in the message. Built-in skills are
offered to Claude and Codex only (`BuiltInSkills.ts`); Antigravity and ACP agents get the three
tools and the one sentence in the video edit line, and the creator's own words decide.

- **Two texts per skill.** The model reads the `description` in `SKILL.md` (it is in the skills
  listing, which has a byte ceiling). The person reads `short_description` in the skill's
  `agents/openai.yaml` in the / menu, for Codex and, since S7V-085, for Claude too
  (`ClaudeSkills.ts` sends it as `shortDescription`). Changing the menu line costs the listing
  nothing.
- **The chat box knows the two skills by name** (`apps/web/src/editor/commentSkills.ts`), for two
  things a provider cannot do: the / menu of an assistant without them says where they work, and
  a send that picks one with no comment tagged is held with a toast, before any turn is paid.

## States

`open` → `sent` (`markSent`, server-side only, when a turn starts) → `resolved`, or `dismissed`.
A `sent` comment may carry `leftOpen` (above); the file's version stays 1, as the key is
optional and an older app drops it when it reads the file.
Only an open comment's note and drawing can change. The assistant can resolve only a comment the
creator sent (above). Reopening makes a resolved, dismissed or left-open comment `open` again. It is not tagged again by itself: the creator uses Add to chat, and it goes out when that message is sent.

`comments.subscribe` sends the list again after every change to the comments **or to the edit**,
since an edit changes the places.
