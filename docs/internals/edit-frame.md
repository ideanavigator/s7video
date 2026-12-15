<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# One frame of the edit

`edit.frame` (S7V-082) draws one timeline frame as the export draws it: canvas fit, zoom and
burned-in captions. A comment's picture comes from it (`edit.frameStill`), so the agent sees what
the finished video shows at that moment. `media.frame` is a different thing: a raw frame of one
source file.

## Same graph, another seek

- **There is one graph.** `edit_frame.py` cuts the export's plan down to the one segment under the
  frame and calls `export.build_graph` with `audio=False`. The canvas chain, the zoom, the
  `subtitles` filter and the colour tags are the export's own lines. Nothing is copied, so a change
  to the export changes the picture too.
- **A ramp frame is a still zoom.** The export draws a ramp as one still zoom per frame; the
  one-frame plan carries that frame's scale (`zoom.scale_at`) with no ramp.
- **Captions come from the whole edit.** The ASS file is built from the full plan and the graph
  numbers its frame `setpts=N+<timeline frame>`, so libass draws that frame's caption. A plan of
  one frame would chunk and clip the captions differently.
- **Scale down last.** The graph runs at the canvas size and the RGB still is scaled after it.
  Laying captions out at 960 px gives other glyph edges than the export's.
- **A gap is the export's black**, with any caption that plays over it. No file is read.

The export decodes each source from its start. One frame can't, so the seek is the only part that
differs, and the part that went wrong first (129 of 240 frames of 23.976 fps media in a 30 fps
edit showed a neighbour). What keeps it exact:

- **Seek whole seconds, about one second early,** with `-noaccurate_seek` and no `-t` (with `-t`
  after a seek FFmpeg 7.1 writes no frame; `-frames:v 1` ends the run). `setpts=PTS+<seconds>/TB`
  then puts the seek back on the timestamps. Whole seconds are a whole number of ticks in the
  time bases these files use; a seek of `m` frames is not. This holds only in a container with
  one time origin (below).
- **`fps=<rate>:start_time=0`, never another start.** `fps` rounds each timestamp to the edit's
  grid relative to `start_time`, converted to the source's time base first. Any start that is
  not a whole number of source ticks moves the rounding by a fraction of a tick: with
  `start_time=2.002` a 25 fps frame at 99.5005 edit frames (29.97 fps) landed on frame 99, not 100. With 0 the rounding is the export's, and `fps` counts from the container start, repeating
  the first decoded frame up to the seek (30 ms for a seek an hour in).
- **`trim=start_frame` counts from the container start**, so the segment's `source_in` becomes
  `first_grid + source_in + frames into the item`. `first_grid` is where `fps` puts the source's
  first frame when the picture starts after the file does (a 0.542 s start is frame 16 at 30 fps).

## MPEG-TS and MPEG-PS are seeked on their own timestamps

The whole-second seek above is used only for MP4, MOV, Matroska and WebM (`Source.steady_origin`,
from FFprobe's format name). In `.ts`, `.mts`, `.m2ts`, `.mpg` and `.vob` files FFmpeg has no
fixed time origin:

- It starts the clock at the earliest stream it reads. The picture alone starts at 0; with
  sound that starts 0.71 s earlier it starts at 0.71. That tick moves `fps`'s rounding for a
  source at another rate than the edit's: without the sound, 75 of 200 frames of a 23.976 fps
  `.ts` in a 30 fps edit were a neighbour. So the export reads an MPEG-TS or MPEG-PS input's
  sound whether or not an item is heard, into `anullsink` when every item is muted
  (`Source.sound_when_muted`, S7V-118): before that, muting a clip moved up to 43 of 120 frames
  of its picture. It costs nothing measurable (a muted 60 s 1080p `.ts`: 7.50 s against 7.48 s
  on FFmpeg 7.1.1). Muting changes only the sound.
- **Only a sound FFmpeg can decode is read when muted**: FFprobe must give the first sound stream
  a codec this FFmpeg has a decoder for, a sample rate and channels. Reading an empty or garbled
  AC-3 track, or a codec it names but can't decode (AC-4, MPEG-H), fails the whole run, and
  muting is the natural answer to a clip with broken sound. Such a clip keeps the old rule (its
  sound read only when an item is heard), and its picture can still move by a frame when muted.
- AVI and MXF have no steady origin either, but muting did not move their picture (0 of 120
  frames, sound 0.71 s early, both FFmpegs), so their muted sound is not read.
- A plain seek moves the origin again: after `-ss` FFmpeg times the file from the container's
  start, not from the streams it reads, and an MPEG-TS seek lands on the keyframe after the seek
  point. A 30 fps clip showed a frame up to 43 away on FFmpeg 7.1.1.

So (S7V-117) `edit.frame` keeps the file's own timestamps and puts the export's origin back itself:

- **`-copyts`** keeps the timestamps FFmpeg reads, through the seek. The graph subtracts the
  export's origin (`setpts=PTS-round(<origin>/TB)`, a whole number of ticks) and then runs the
  seek path above: `fps=<rate>:start_time=0`, `trim` counted from the origin.
- **The origin comes from FFprobe**: the start of the first video stream, or of the first audio
  stream when that is earlier and the export reads the sound (`export_origin`, from
  `reads_sound`: always with `sound_when_muted`, otherwise when an item of the input is heard;
  the same rule as `origin_chain`, which reads the sound when the export does).
- **One packet scan of the whole file** (FFprobe, no decoding) lists the video keyframes. The
  seek goes to the decode time of the last keyframe at least a second before the frame. A fixed
  head start is not enough: with a keyframe every 6.25 s, a 1 s head start drew the wrong frame
  for 120 of 120 frames.
- **The picture's timestamps must never step back, anywhere in the file**, by any amount. Two
  recordings joined (camcorder `.MTS` files put end to end, a recorder whose clock resets) can
  reuse the same times. The export mends the step and shows the first recording, but FFmpeg's
  MPEG-TS seek searches the whole file by timestamp and can land in the second. `showinfo` can't
  tell: the times are in range. Before the rule, a restart 2 minutes after the frames (past a
  scan that stopped near the frame) drew 15 of 15 wrong, heard and muted, and a clock 6.5 s back
  just after them drew 7 of 15 wrong, muted. So the scan reads to the end.
- **The file must start on a keyframe at the picture's start, and its first decoded picture
  must be there too.** The export counts frames from the first one the decoder puts out. In a
  capture cut mid-GOP that is the first keyframe, seconds after the first packet. In H.264 with
  intra refresh every keyframe after the first is a recovery point that FFprobe also flags, and
  a capture cut at one decodes its first picture 0.75 s after its first packet: the seek drew 10
  of 10 frames wrong. So the first picture is decoded once (`-frames:v 1` and `showinfo`, up to
  one GOP or refresh) and kept with the scan.
- **`showinfo` reports the first decoded frame after the seek.** It must be no later than the
  keyframe the seek went to (a decoder waiting for a refresh to complete, or a seek that landed
  elsewhere), and an edit frame or more before the frame wanted, or the picture is drawn again
  from the start. An intra-refresh recording therefore pays for a seek and a read from the start.
- **Timestamp jumps.** The export lets FFmpeg mend a jump in these files' decode times (over
  10 s forward, or over 0.1 s back), and `-copyts` turns that off. The scan looks for one up to
  5 s past the frame (the export reads ahead of the frame) in the streams the export reads: a
  step back of more than 0.1 s, a step forward of more than 5 s, picture and sound starting more
  than 5 s apart, or a picture whose timestamps stop short of the frame before the file's end. A
  smaller step back in the sound is left alone by both: three 20-minute clips joined have a 21 ms
  step back in the sound at each join, and are seeked exactly. A jump forward later in the file
  keeps the seek (the times still rise). A 33-bit timestamp wrap is no jump: FFmpeg and FFprobe
  both unwrap it.
- **One picture, more than one video stream:** read from the start. FFmpeg's seek searches the
  times of a stream it picks, which might not be the one drawn.
- **One time limit for the whole picture**: 28 s for probe, scan and renders, under the server's
  30 s call limit, and each tool run keeps its own 25 s inside it, as before. The scan and the
  first picture have 12 s each, so a file too big to scan in time leaves the read from the start
  at least about 15 s. A scan or first picture that fails or runs out of time means no seek for
  that file (kept, unless the picture's own limit cut it short); a seeked render that runs out of
  time is not followed by the read from the start, which could only be slower.

**The fallback is the export's own way**: no seek, plain `fps`, `trim` counted from the first
video frame, `-t` to stop a second after the frame, and the sound read as the export reads it.
It is used when the picture's timestamps step back anywhere, the file does not start on a keyframe
or its first picture comes later, the scan finds a jump near the frame or fails, no keyframe is a
second or more before the frame (the first second or so), or the first decoded frame comes after
the keyframe or too late. It costs the decoding of
everything before the frame: about 0.03 s per second of 1080p H.264 on an M4 Max, so far into a
long clip it still runs into `run_tool`'s 25 s limit ("ffmpeg took too long", no picture).

**Cost of the seek.** Most of a first picture is the scan, which reads every byte of the file
(some 20 times faster than decoding it), and so costs the same wherever the frame is. Decoding
the file's first picture adds under 0.1 s. 1080p H.264 `.ts` at 8 Mb/s on an M4 Max, both
FFmpegs (7.1.1 and the bundled 9.0.2), a quiet machine:

| Clip           | Full scan alone | First picture, 1:00 in | First picture, 10 s before the end | Next pictures (scan kept) | From the start, near the end |
| -------------- | --------------- | ---------------------- | ---------------------------------- | ------------------------- | ---------------------------- |
| 20 min, 1.3 GB | 1.0 s           | 1.5 to 1.8 s           | 1.6 to 1.7 s                       | 0.13 to 0.25 s            | about 20 s                   |
| 60 min, 3.8 GB | 2.8 to 3.1 s    | 4.1 to 4.4 s           | 4.2 to 4.4 s                       | 0.14 to 0.26 s            | over 25 s: no picture        |

Before review round 2 the scan stopped two minutes past the frame, so a first picture early in
a long clip was cheaper (about half a second a minute into the hour). Reading to the end is what
makes a later step back visible. Under load the reviewer measured 6.9 to 7.2 s for the hour's first picture.
A clip at camcorder rates (24 Mb/s) an hour long would take about three times as long to scan.
Past the scan's 12 s the file is not seeked (kept, so later pictures don't try again) and its
pictures are read from the start as before.

**The time limit.** The base gave the read from the start its own 25 s. Now the whole picture
has 28 s and each tool run still has up to 25 s of it, so the read from the start keeps its full
25 s as long as probe and scan take 3 s or less: a clip up to about an hour at 8 Mb/s. Past that,
a picture that falls back gets 28 s less the scan, at least about 15 s.

**The scan is kept** in the engine per file (path, size and modification time; the newest 16
files), with the first picture's time, so the next comments on the same clip skip both. The
engine's memory is the only store: a restart scans again, and nothing is written to the project.

**Not taken:** a seekable MP4 copy made on import costs 97% of the clip's size on disk, and its
own time origin gave the wrong frame for up to 70 of 120 frames until patched. A longer time
limit would hold the one render slot for 20 to 36 s and still miss a few-seconds target.

## Tests

The unit tests compare every frame of three rate pairs with the export graph's frames, bit for
bit, through the exact tie (23.976 in 30: source frame 400 is at 500.5) and the near one above,
and do the same for MPEG-TS and MPEG-PS clips whose sound starts before the picture, heard and
muted, a minute in, in the last frames, with a long keyframe gap, a timestamp wrap, a jump, a
small step back in the sound, an H.264 and an MPEG-2 file cut mid-GOP, two recordings joined whose
second clock steps back just after the frames or restarts 2 minutes after them, H.264 intra
refresh (whole, and cut at a recovery point), interlaced MPEG-2 and H.264, two video streams, and
when the first decoded frame comes too late, the scan fails or a seeked render runs out of time. The reference
(`reference_stills`) is the export's render graph with its sound, so it has the export's time
origin. One flat colour pins the still's RGB (Rec.709, TV range) on its own.
Golden `edit-frame-parity` does it on real footage at 9:16, 1:1 and 16:9, on a gap, zooms, an
HDR clip, MPEG-TS and MPEG-PS clips (a long keyframe gap, a wrap, a jump, a restarted clock near
and far, mid-GOP and intra-refresh captures and interlaced pictures among them; a 20-minute 1080p
`.ts` with `S7VIDEO_GOLDEN_LONG=1`), and compares loosely (SSIM ≥ 0.95) with the H.264 MP4. The H.264 comparison can't be
tight: against the encoded file a frame scores 0.96 to 1.0 and its neighbours 0.98, so only the
lossless comparison tells frames apart.
Golden `export-muted-parity` checks muting itself: MPEG-TS, MPEG-PS and `.m2ts` clips exported
heard, muted and partly muted give the same frames, bit for bit on the lossless graph and in
`edit.frame`, and the same H.264 frames.

## The cache

`EditFrameService` keeps each picture in `<project>/.s7cache/frames/<32 hex>.png`, 960 px on the
long side, and prunes to the newest 200.

- **The key is what the pixels depend on** (`frameKeyParts`): canvas, frame rate, the source
  frame under the frame with its clip and zoom, and the caption tracks. Muting is not in it: the
  export reads an MPEG-TS or MPEG-PS clip's sound whether or not it is heard (S7V-118), so a mute
  never changes the picture. The exception is a sound FFprobe can't read (above): a heard export
  of such a clip almost always fails on its sound, so a picture cached while it was muted is
  left to answer. A cut or trim elsewhere keeps the picture. With no caption items the transcripts caption the edit and are placed
  through every cut, so then the whole video track is in the key.
- **Two refusals are in the key:** a frame past the end of the edit, and a second video track or
  an overlay track in use. An older picture never answers for those. The engine's other refusals
  (an image or sound file on the video track elsewhere, a sound-track file with no sound, a
  document that fails validation) are not in the key, so a picture cached before them still
  answers.
- **Read as the asset routes read:** from the real path, no link followed, and only a PNG. The
  reply is base64, so the browser can draw on it and export the result on a LAN connection too.
- **The app's version is in the key**, so an update that changes a caption look, the graph or the
  bundled FFmpeg serves no older picture. `RENDER_VERSION` is there for the same change between
  two versions, in development. The FFmpeg binary is not in the key: swapping the developer's
  FFmpeg keeps the pictures.
