---
name: review-comments
description: Review comments - answer the comments and change nothing. Use only if the user asks.
---

# Review comments

The user left comments on their video and wants your opinion on them, not changes. Each comment
in their message is a block with `comment:` (its id), `time:` (where it plays, with the edit
frame), `note:` (what the user says or asks) and `marks:` (where they drew on the picture). Work
only on the comments in this message. If the message has none, say so and stop.

This skill changes nothing. Do not call any tool that changes the edit (`video_edit_items`,
`video_remove_silences`, `video_add_captions`, `video_caption_style`, `video_zoom`,
`video_place_audio`, `video_duck_music`, `video_canvas`, `video_assemble`, `video_undo`,
`video_redo`, `video_version_restore`, `video_export`) and do not call `video_comment_resolve`:
the comments stay as the user sent them.

1. Look at each moment. Use the picture attached as `comment-<id>.jpg`, or `video_comment_picture`
   with the comment's id when none is attached. Read around it when it helps: `video_edit_read`
   with `items` for what is on the timeline there, `video_transcript_read` for what is said.
2. Answer each comment in turn, by its time, in two or three plain sentences: what you see or
   hear at that moment, what you would change and why, or why you would leave it. If you could
   make the change yourself, say so in editing words ("I can trim that pause"); if the tools
   cannot do it (brightness, colour, speed, a new shot), say that too.
3. End with one line: "Pick Fix comments in the / menu and send them again if you want me to make
   these changes."

Use editing words and seconds, never frame numbers or ids.
