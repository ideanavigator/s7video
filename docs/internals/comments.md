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

## States

`open` → `sent` (`markSent`, server-side only, when a turn starts) → `resolved`, or `dismissed`.
Only an open comment's note and drawing can change. The assistant can resolve only a sent comment.
Reopening makes it `open` again, so it goes out with the next message.

`comments.subscribe` sends the list again after every change to the comments **or to the edit**,
since an edit changes the places.
