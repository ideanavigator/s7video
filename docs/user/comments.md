<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# Leave comments on your video

While you watch your edit, point at what you want changed instead of describing where it is.

1. Pause at the moment. Click **Comment** above the player (the speech bubble with a plus), or
   press **C**.
2. Type what should change, for example "cut this look-away" or "this caption is too small".
3. If it helps, draw on the picture: a **box**, an **arrow** or a quick **freehand** mark. Undo
   takes the last mark away and the eraser clears them all. A comment holds up to ten marks. You
   can keep typing after you pick a tool or draw: the note keeps the keys.
4. Press **Enter** to save. **Esc** leaves without saving. Shift+Enter starts a new line. After
   either, **Space** plays again and **C** starts the next comment.

A dot appears on the timeline's ruler at that moment, and the comment is listed in the **Comments**
tab with a picture of the frame and your marks. While the tab has more comments than fit, the
timeline shows only its ruler, with the dots, so several comments show at once; the arrow beside
the tabs brings the timeline's tracks back, and the app remembers your choice.

## Send your comments to the assistant

Every comment you save also appears as a tag in the chat box, for example "0:12 cut this
look-away". When you have finished reviewing, type what you want, such as "fix these" or "what do
you think of these?", and send. The assistant gets each tagged comment with its moment, your note
and where you drew. Claude and Codex also get a picture of the frame with your marks, for the
first ten comments in a message; other assistants get the words only. You can also send the tags
with nothing typed.

- Each tag has a line of its own, and what you type starts on the line under them.
- Point at a tag to see its picture and the whole note. Click it to jump to that moment.
- To hold a comment back, click its tag and press **Backspace**, delete it like any text, or use
  the crossed-out speech bubble on its row in the Comments tab. The comment stays in the list as
  **Not sent**; the speech bubble with an arrow (**Add to chat**) tags it again.
- After sending, point at a tag in your message. If the message went without that comment's
  picture, the card says so. A picture you took out of a queued message yourself stays out: the
  assistant cannot ask for it. One that was only left out for room (past the tenth comment, or an
  assistant that takes no pictures with a message) it can ask for while it works on the comment.
- In the Comments tab, **In your message** means the tag is waiting in the chat box, **Waiting to
  send** means its message is queued behind the assistant's current work, and **Sent** means the
  assistant has it.
- Nothing is sent until you send the message. A comment whose moment you cut before sending is
  taken out of your message, and the app tells you. If the app can't check your comments at that
  moment, it sends nothing and asks you to try again.

## Have the assistant fix or review them

Type **/** in the chat box and pick one of these before you send your comments:

- **Fix comments**: the assistant makes the change each comment asks for and ticks the comment
  off. In the Comments tab it shows **Fixed in v15** with a short note of what changed; v15 is the
  version that holds the changes, and one undo takes them all back. Click **Fixed in v15** to see
  that version in the Versions tab. If the note is too long for the row, point at the row (or
  move to it with the keyboard) to read all of it.
- **Review comments**: the assistant answers each comment in the chat and changes nothing. No new
  version appears and your comments stay **Sent**.

- If the assistant can't do what a comment asks (make the picture brighter, for example), it
  leaves that comment open and tells you why in its reply. Its row shows **Left open** with the
  reason, such as "I can't make the picture brighter yet". It still counts as waiting. To ask
  again, press the round arrow (**Reopen**) on its row: the reason goes, and you can change the
  note, add it to chat and send it. Or dismiss it to put it aside.
- A comment it answered without changing the edit shows **Resolved** instead of a version.
- Not right? The round arrow (**Reopen**) on the comment's row brings it back. Change the note if
  it helps, add it to chat again and send: the assistant works on it only after you send it again.
- s7video shows the assistant only the comments you sent in its own chat. A comment you sent in
  one chat is not shown to the assistant of another chat until you send it there too. While it
  works on them it can look at a sent comment's picture again. Your comments are still files in
  the project folder, which an assistant working in that project is able to read, as it can any
  other file there.
- The number in **Fixed in v15** names the version that held the fix. It stays if you undo that
  version; reopen the comment if it is no longer fixed. After a history clean-up removed that
  version, the comment shows **Resolved**.
- Pick a skill only with comments in the message. With none, the app holds the message and says
  "No comments in this message. Add them from the Comments tab, then send."
- **Fix comments** and **Review comments** are in the / menu for Claude and Codex. With another
  assistant the menu says so when you type their names; say what you want in your own words
  ("fix these", "only tell me what you think").

## Find and change a comment

- Click a dot on the ruler, or a comment in the list, to jump to its moment. Your marks show on the
  picture until you play on. Two comments on the same moment show as two dots side by side.
- Click a comment's picture to see it full size.
- The pencil changes the note of a comment you have not sent yet.
- The box icon puts a comment aside (**Dismiss**), and the round arrow brings a fixed or dismissed
  comment back (**Reopen**).
- The bin deletes a comment for good.
- A comment whose moment was cut has no time, so its buttons name it by its note, for example
  "Delete cut comment “drop this beat”".

The Comments tab says how many comments are still waiting, for example **Comments · 2 waiting**.
A comment waits until it is fixed, resolved or dismissed, as long as its moment is still in the
edit. A comment whose moment was cut is listed but not counted. With none waiting the tab says
**Comments**. When the Editor is too narrow for every tab, it says **Comments · 2**.

## Good to know

- Comments are not part of your edit. Adding, changing or deleting one never makes a new version,
  and undo does not touch them.
- A comment stays with its moment. Cut something before it and its dot moves along; undo, and it
  moves back.
- If you cut the moment itself, the comment stays in the list as "This moment was cut in v16", with
  no dot. Bring the moment back and the comment is back on the timeline. Dismiss a cut comment and
  its row says **Dismissed**, still with the moment it lost.
- Comments go on your main edit. While you preview an older version or a clip from Media, Comment
  is off and the dots are hidden; go back to the main edit first.
- A comment needs a clip under it. On a gap between clips, Comment says so; move to a moment with a
  clip and comment there.
- Sometimes the picture of a frame can't be made, or takes too long (far into a long camcorder
  clip, for example). Your note is still saved, without a picture.
- Comments and their pictures are kept in your project's folder on this Mac.
