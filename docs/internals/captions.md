<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# Captions in the edit

"Add captions" (S7V-075, the `video_add_captions` tool and `add-captions` skill) writes a caption
track into `edit.json`. The timeline shows it, the player draws it, and the export burns it in.

**Captions come only from a caption track with items** (PO, 2026-12-23, S7V-179). A transcript
alone never captions the export, the player, a comment's frame or Export for editors, and Export
never asks for one. This replaced S7V-046's fallback, which captioned every clip with sound from
its transcript when no caption track had items (and refused to export without one), so an old
project with no track now exports without captions until the editor asks for them.

## The transcript caption track

- One track, `metadata.s7.source = "transcript"`, label "Captions", id `C1` unless that id is
  taken. Asking again rebuilds it; there is never a second one.
- One caption item per uncut run of the first video track (the track the export renders), with
  its words in timeline frames and its clip in `metadata.s7.media`. The mapping is
  `packages/shared/src/captionWords.ts`, a port of the engine's `map_words`.
  `captionWordsParity.test.ts` checks every word against `captionWordsParity.reference.json`
  (written by Python) everywhere, and against Python itself where uv is installed (on `PATH` or
  `UV`); there it also checks the reference is current. Change one, change the other, then
  `S7VIDEO_GOLDEN_UPDATE=1` rewrites the reference.
- Only clips with sound get captions (`captionMediaOf`): a clip without audio can't be
  transcribed. A clip with sound and no cached transcript refuses the tool ("Transcribe the clip
  first"), and nothing changes; the agent transcribes and asks again.
- Items follow runs, so a caption never spans a cut join (golden `caption-track-export` pins the
  ASS events, unchanged since they equalled S7V-046's transcript chunks).

## Rebuilt inside every change

`EditDocumentService.apply` rebuilds the track whenever a change alters the first video track's
items: silence removal, transcript cuts and restores, timeline gestures and assembly. The
`setCaptions` is applied to the same draft before validation, under the project lock, so the
edit and its captions share one revision, one version and one undo step. The version line is
worded from the caller's ops only, so a cut still reads "Cut words in the transcript".

- The rebuild reads the transcripts from `.s7cache/transcripts/` directly (`transcriptCache.ts`),
  not through `TranscriptService`, which depends on the edit service.
- A caption track without the mark (hand-written, or from an older tool) is never rebuilt.
- A clip whose transcript can't be read (its drive unplugged, the cache cleared) keeps its caption
  items instead of losing them. `carryCaptions` moves each word through its source frames, as
  the cut moved the clip (a move shifts it; a trim, cut or delete clips or drops it). **Every
  carried caption lies inside one video item**, and its words map through that item: words that
  land in another item, or moved by another amount, start a new caption, so no caption spans a
  hole or another clip. A word goes through the item it came from (same id) while that item
  still shows it; only a split's new half or a delete falls back to another item of the clip, and
  never to one that showed those frames before, so a repeated part keeps both copies. Only a
  word that would share a frame with another caption is dropped,
  so the track always validates (`captionCarry.test.ts`, 500 seeds with 2-3 unreadable clips).
- **The player's note** (`missingCaptionTranscripts`) names the clips with sound and no readable
  transcript, only while the transcript track has items. It says "Transcribe it again" when the
  track holds captions from that clip's transcript, else "Transcribe it". Closing it keeps it
  closed for the session, per project, for the clips it named (the editor store, not saved): a
  shorter list stays closed, a clip it didn't name brings it back, and so does a reload, because
  those clips' captions are still out of date for the next export.
- Undo, redo and "make current" restore whole documents, captions included; they never rebuild.
- Caption rows are read-only on the timeline: a press on one seeks, and split and delete skip
  them (the rows are `locked` in the timeline model).

## Fixed caption words (S7V-086)

The agent's `video_edit_items` op `captionText` changes a caption's words. A caption item is a
whole uncut run and is rebuilt after every cut, so the fix can't live on the item.

- **The mark is on the track.** `metadata.s7.fixes` of the transcript caption track holds one
  record per fix: `{media, from, to, words}`, all in the clip's own frames at the edit's rate. It
  says "this stretch of this clip's speech reads these words". `edit.json` stays version 1:
  `metadata` was always free-form, and the engine reads only the items.
- **A fix is a correction to the transcript's words, inside the edit.** `captionItemsFor` applies
  the fixes to a clip's words before it maps them through the runs. So a cut, trim, move, split
  or delete elsewhere, a fresh "add captions", and "caption that clip too" all give the fixed
  words; undo and redo restore whole documents, fixes included. With no fixes the words and the
  output are exactly as before (`captionCarry.test.ts`, the caption goldens).
- **Which words a fix replaces:** a transcript word goes when at least half of it, or at least
  half of the fixed stretch, lies in the other; a neighbour that only touches the stretch stays.
- **A word the clip's edge had cut:** a caption shows only the piece of it inside the clip, so the
  stretch holds that piece and the half rule can miss the word. A fix whose stretch starts at its
  run's first frame or ends at its last is marked `cutStart` or `cutEnd`, and then the word
  holding the stretch's first or last frame goes whole, however little of it showed. So after a
  fix the caption reads exactly the new text, for one word or many, and still does once the clip
  is longer (`itemEdits.test.ts`: 12,000 seeded calls). This needs words that don't overlap,
  which the next point keeps true.
- **Transcript words never share a frame** (S7V-119). Every word gets at least one frame, so an
  aligner word with no length could share its frame with the next word, and the half rule would
  then take or leave the neighbour. `transcript_words.apart` makes each word start at or after
  the end of the word before it: the earlier word ends where a later-starting word starts, else
  the later word starts where the earlier ends, else (wholly inside it) the two become one word
  ("a b"). `words_to_frames` applies it when a transcript is made; `map_words` and its port in
  `captionWords.ts` apply it when saved words are read, so older transcripts read the same way
  with no re-transcription (`captionWordsParity.test.ts` keeps them equal).
- **Cut speech:** the fix's words are clipped by a cut like any word. Partly cut, the words with
  frames left stay; wholly cut, nothing shows; put back (a trim outwards, a restore), the fix is
  there again. It is never dropped from the track.
- **Every place that plays the speech shows the fix**, a repeated part included. A change to the
  fixes rebuilds the track in the same change, as a change to the video track does.
- **A new transcript of the clip** keeps the fix: it belongs to the moment in the clip, and
  replaces whatever words the new transcript has there.
- **A later fix** is applied after the earlier ones; an earlier fix lying wholly inside it is
  removed from the list, unless it holds back a cut word (`cutStart`, `cutEnd`) that the later
  fix does not: only a fix cut at that same frame stands for it.
- **A clip whose transcript can't be read** keeps its items (above), so the op also sets the
  item's own `text` and `words`; `carryCaptions` then carries the fixed words through cuts.
- **Word timing is kept** (`retextCaptionWords`). The old and new words are compared from both
  ends; the words between the first and last difference are the changed stretch.
  - As many new words as old: each takes the old word's start and length.
  - Another number: the new words share the stretch's frames evenly, first frame to last; a
    stretch with fewer frames than words puts several words in one slot. Words outside the
    stretch are untouched.
  - Words only added share the time of the word before them (the word after, at the start).
  - A caption with no `words` gets the new `text` only, and the export spreads it by characters.
- **Captions made from the speech can't be trimmed, moved, split or deleted one by one**: the
  next rebuild would undo it. The tool refuses and names `captionText`. Hand-made caption
  tracks take every op, and a text change there is a plain item change with no fix record.
- Golden `agent-caption-text-edit`: two fixes through the tool's ops, then a later cut, drawn by
  `edit.frame` and the export graph.

## Caption looks (S7V-037)

The looks are ours: `s7-neutral` (Plain, the default), `s7-box` (Boxed), `s7-karaoke`
(Highlighted word) and `s7-minimal` (Minimal), all Inter Bold, the one bundled OFL font.

- **The folder is the registry.** Each look is a JSON file in the engine's `styles/captions/`;
  `load_style` reads only `s7-*` ids found there and refuses the rest ("is not one of ours"), and
  a look whose font isn't bundled fails plainly instead of falling back to a system font. The app's
  list (`CaptionPresetId`, with the plain names) is in `contracts/engine.ts`; a server test keeps
  the two the same. Optional keys: `box` (border style 3, the padding as the outline width),
  `outline`, `highlight`. Every look keeps the platforms' safe zone; margins grow by the outline or
  padding (plus its anti-aliased pixel) and the shadow, and keep a pixel of slack left and right
  of every line, because libass fits a line's advance to the margins and anti-aliasing and side
  bearings put up to a pixel of ink past it. So the whole caption stays inside (golden
  `zoom-crop-presets` checks every still's pixels).
- **One look per edit.** The export, the stills and the server read the same rule
  (`export.caption_style`, `captionLookOf`): the first shown caption track with items that names
  a look, else a shown caption track's (the transcript track before its clips have words), else
  `s7-neutral`. The look lives on the track, not its items: rebuilds replace only items, so a look
  survives every cut. The track's `custom` (S7V-099, below) is read by the same rule
  (`export.caption_custom`, `captionCustomOf`).
- **Picking a look on an edit with no captions adds them** in that look, in the same change (PO,
  2026-11-12): `CaptionTrackService.setStyle` runs `captionTrackOps` and `setCaptionStyle` in
  one apply. An empty unmarked track would not be the one "add captions" rebuilds, and a later
  "add captions" would add a second track without the look. The `video_caption_style` tool uses it.
- **The highlighted look shows each chunk once per word being said**, the word in the accent
  colour until the next word starts: one ASS event per word state (`captions_ass.cues`). ASS `\k`
  karaoke was not used: it times syllables in centiseconds from the event's start, so a word's
  switch can land a frame off, and it leaves earlier words lit. Word states start on frame
  boundaries with `frame_to_ms`, as every chunk does, and they are exactly the stills the player
  needs. A 10-minute talk has at most four times the entries of the plain look, and the reply stays
  under 200 KB (`CaptionStillsService.test.ts`).
- **Previews** (`captions.preview`) draw a sample line at the project's canvas with the same ASS
  builder and libass, cut to the caption band and shrunk to 240 px. Every look is cut to one band,
  sized for the largest look, so a smaller look (Minimal) shows smaller, as in the export
  (S7V-107). The picture under it is the `background` PNG the server passes, else a flat slate.
  Each sits in its look's cache folder as `preview-<16 hex>.png`, named by the background's path,
  size and time too. Golden `zoom-crop-presets` compares each with the exported frame of the same
  caption, on the slate and over a clip.

## Captions in the chat (S7V-099)

The Editor has no caption controls (the PO called S7V-037's look strip "really bad UX"): the user
shapes captions by talking to the agent, through `video_caption_style` and `video_add_captions`.

- **The looks in the chat.** `video_caption_style` with neither `preset` nor `custom` changes
  nothing and answers with the four looks: each name, then its preview on a line of its own (a
  markdown hard break), so the pictures line up at any width. A preview is a markdown image of
  its real path (`CaptionStillsService.previews`, opened no-follow like the stills); the chat's
  markdown draws a local path through its own signed `media-file` URL each time, in Claude and
  Codex threads alike. Not S7V-079's still URL: its token expires, and a chat message is kept for
  good. For the same reason previews live in `.s7cache/captions/previews/<look>/`, which the
  stills' pruning never touches: custom styles add look folders, and four previews would
  otherwise be pruned after a restyle or two.
- **Over the user's video** (S7V-107). The server draws the background with `edit.frame` on an
  edit holding only the first clip, at most 960 px, without captions: the middle of the clip's
  first spoken line (words until a half-second pause), or of the clip with no words. So the
  picture is the export's, and a cut or caption elsewhere keeps it. Frames live in
  `previews/frames/`, named by what the frame shows (clip, source frame, zoom, canvas, rate) and
  the app's version; the newest 20 stay, never the one in use. Each new frame also adds four small
  previews (one per look) that are never pruned, so the look folders grow with each new first
  clip or moment. With no clip, or a frame the engine can't draw or read, the looks draw on the
  slate. The engine reads the frame as one file (`-pattern_type none`): a `%` in the project
  folder's name would otherwise make ffmpeg read a numbered sequence.
- **Styles in words.** `custom` holds `textColor`, `highlightColor`, `boxColor` (`#RRGGBB`),
  `size` (0.6–1.6) and `position` (`top`, `middle`, `bottom`) on the caption track, beside its
  look. `captions_ass.styled` applies it to the look's file before the ASS is built, so the
  export, the player's stills (whose look folder hashes it) and the editors' `.ass` draw it the
  same way; golden `caption-overlay-parity` covers two custom styles. A custom box colour is
  solid: each line of a caption has its own box, and two see-through boxes show a seam where they
  overlap. A track without `custom` hashes and draws exactly as before. The tool's schema
  advertises `custom` as a bare object (its fields would cost about 250 B on every turn); the
  handler checks each field and refuses anything else by naming what can change, a box or
  lit-word colour on a look that has none included (`CAPTION_LOOK_PARTS`, kept in step with the
  style files by a test). The `caption-style` skill names the fields. A new `custom` merges into
  the track's own; the look's own size and the bottom are stored as nothing.
- **Editing words, not codes.** Replies and version notes name the skill's colours ("orange",
  "blue box"; any other is "a custom colour") and say a size as "bigger" or "a bit smaller"
  (`describeCaptionCustom`). They don't count captions: a caption item is a run of a clip, not a
  line the player shows.
- **Captions already in the picture.** The transcribe job reads ten frames with Apple Vision
  (`burned_in.py`, on the device, in the language Vision detects) and stores `burnedInCaptions`
  (`found`, `confidence`, `region`) with the transcript, never the text. It decides by variety:
  enough frames show a line that is mostly the words being said, and at least two different
  lines match. A sign or name card is one line, and a line in nearly every frame is part of the
  picture. Chinese, Japanese and Korean match by character pairs, with the speech joined across
  words: single characters let unrelated text match on particles (12% false "found" with four
  lines of a shop notice a frame; none with pairs, `test_burned_in.py`). Each input decodes on one
  thread (ten default decoders peaked at 8.75 GB on 4K HEVC), and any failure leaves the clip
  unchecked.
- **Asking first, only when adding.** The question comes only when captions would be added to a
  clip with `found: true`: one with speech in its placed part that the transcript track doesn't
  caption yet. `video_add_captions`, and `video_caption_style` or the looks on an edit with no
  captions, read `confirm` three ways: `true` adds ours to that clip too, `false` captions only
  the other clips and leaves it as it is (S7V-109), and without it they refuse (`CaptionsError`
  `burned-in`) so the agent asks first. The question names the clip by its file name and offers
  choices that fit where ours would go: "talk.mp4 already has captions near the bottom. Add ours
  at the top, add them anyway, or leave it as it is?", or "…; ours would be at the top. Add them,
  or leave it as it is?" when they already would be. On a first add, with no transcript track
  yet, and when other clips have speech, it also offers "add them only to the other clips": that
  answer is the same call with `confirm: false`, which builds the track from the other clips'
  transcripts and names the clip left as it is, in the same "keeps its own captions" sentence;
  with no other clip to caption it changes nothing and says so (S7V-109). Once the track exists
  the other clips already have ours, so the question leaves that choice out.
  A rebuild after a cut or placement leaves such a clip out, and `video_assemble`'s reply names
  a clip it placed that way into captioned edits (S7V-109). Restyles and the
  looks on existing captions never ask: they change the captions that exist, and the reply names
  the clip that kept its own ("talk.mp4 keeps its own captions; say "caption that clip too" to
  add ours"). That phrase is `video_add_captions` with `confirm: true`: it rebuilds the track's
  items in the look and `custom` the track already has, and the note says "Added captions to
  talk.mp4". A yes given at the looks travels with the look the user then picks, once; it is
  never kept for the rest of the conversation. A clip transcribed before the check behaves as
  before.

## The player overlay

The player shows stills drawn by the export's own renderer, so the preview cannot drift from the
export (PO, 2026-11-06). Spike A4 measured HTML text against libass at 0.86 SSIM in the caption
band; the same ASS through the same libass is pixel-equal before scaling.

- The engine picks the chunks with the export's own `export_chunks`: the caption items, and
  nothing without them (`test_captions.py`).
- The engine's `captions.render` builds the export's chunks and its ASS events in the edit's look
  (`cues`, `build_cues`), retimes one event per second, and has FFmpeg's `subtitles` filter draw
  them twice, over black and over white, as the export draws them over the video. The two give
  each pixel's alpha and colour exactly (a matte: 255·α = 255 − (white − black), colour = black ÷
  α), saved as straight-alpha RGBA PNGs, so a still composited over any frame is what libass
  blends there. **Not `subtitles`' own `alpha=1`:** it blends alpha as one more colour channel, so
  its PNGs held premultiplied colour, and a semi-transparent colour's opacity twice (the boxed
  look's 72 % box came out at 52 %, lighter in the player than in the export; S7V-037).
- The engine keeps the stills in `.s7cache/captions/<look>/<cue>.png`. `look` hashes the canvas
  size, the look's id and style file's bytes, the bundled fonts and `RENDER_VERSION` in
  `methods/captions.py`; `cue` hashes the event's words and its lit word. Timing never changes a
  still, so undo and trims draw nothing, and a cut draws only the cues it makes new; switching
  looks back and forth draws nothing either. **Bump `RENDER_VERSION` when the drawing changes in
  a way those inputs don't show** (the ASS builder's code, the FFmpeg arguments; 2 since S7V-037).
  The newest 4 looks (the four looks at one canvas) and 4,000 stills are kept; drawing happens in
  a `.tmp-*` folder inside the cache, removed on any exit, and never counted.
- `captions.stills` names the stills; it doesn't carry them (S7V-079). Inline base64 was 13.3 MB
  for a 10-minute talk (534 chunks, 452 stills, `test_reply_size_for_a_ten_minute_edit`); the
  names are 38.6 KB (`CaptionStillsService.test.ts`). The reply carries one signed asset URL for
  the look's folder (a `caption-stills` claim, minted by the same read-scope RPC), and a still is
  that URL plus its file name: one token, not one per still. The route serves only a 32-hex-digit
  `.png` in the project's own `.s7cache/captions/<look>/`, opened by its real path with
  `openMediaFile` and streamed from that descriptor, so a link anywhere on the way, or one swapped
  in later, is never read (`captionStillFile.ts`). The call's timeout grows with the number of
  words.
- `<look>/<text>` hashes everything a still's pixels depend on, so the web keeps each still by that
  key as an object URL (`captionStillUrls.ts`): a cut fetches only the stills it makes new, and a
  remount shows cached stills on its first frame. The token changes with each reply, so the HTTP
  cache alone can't do this. The cache is a per-project atom with the reply query's 5-minute idle
  time; its finalizer revokes every URL, so a closed project frees its stills. A still that fails
  to load hides its chunk and is asked for again with the next reply.
- The web refetches only when the stills could change (`captionStillsSignature`: the captions,
  canvas, rate and end; with no caption items also the cut and finished transcriptions), keeps
  the previous stills with an "Updating captions…" note until the new ones are drawn and fetched,
  and swaps the `<img>` from the player's frame clock outside React. A muted caption track has no
  stills, as it exports nothing.
- Golden `caption-overlay-parity` composites each still on the uncaptioned export and compares it
  with the captioned export at 9:16, 1:1 and 16:9, in every look.

Shipped builds need FFmpeg's `subtitles` (libass), `blend`, `negate`, `extractplanes` and
`alphamerge` filters in the bundled LGPL FFmpeg (S7V-016); all are part of FFmpeg's own filters.
