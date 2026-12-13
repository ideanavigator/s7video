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
  sound that starts 0.71 s earlier it starts at 0.71. The export reads an input's sound when one
  of its items is not muted, and that tick moves `fps`'s rounding for a source at another rate
  than the edit's: without the sound, 75 of 200 frames of a 23.976 fps `.ts` in a 30 fps edit
  were a neighbour.
- A plain seek moves the origin again: after `-ss` FFmpeg times the file from the container's
  start, not from the streams it reads, and an MPEG-TS seek lands on the keyframe after the seek
  point. A 30 fps clip showed a frame up to 43 away on FFmpeg 7.1.1.

So (S7V-117) `edit.frame` keeps the file's own timestamps and puts the export's origin back itself:

- **`-copyts`** keeps the timestamps FFmpeg reads, through the seek. The graph subtracts the
  export's origin (`setpts=PTS-round(<origin>/TB)`, a whole number of ticks) and then runs the
  seek path above: `fps=<rate>:start_time=0`, `trim` counted from the origin.
- **The origin comes from FFprobe**: the start of the first video stream, or of the first audio
  stream when that is earlier and the export reads the sound (`export_origin`; the same rule as
  `origin_chain`, which keeps reading the sound when the export does).
- **One packet scan** of the file from its start (FFprobe, no decoding) lists the video
  keyframes. The seek goes to the decode time of the last keyframe at least a second before the
  frame. A fixed head start is not enough: with a keyframe every 6.25 s, a 1 s head start drew
  the wrong frame for 120 of 120 frames.
- **The file must start on a keyframe at the picture's start** (its first video packet is a
  keyframe whose time is the stream's start). The export counts frames from the first one the
  decoder puts out; in a capture cut mid-GOP that is the first keyframe, seconds after the first
  packet, and the seek would count 43 frames off with nothing to show for it.
- **`showinfo` reports the first decoded frame.** It must come an edit frame or more before the
  frame wanted, or the picture is drawn again from the start.
- **Timestamp jumps.** The export lets FFmpeg mend a jump in these files' decode times (over
  10 s forward, or over 0.1 s back), and `-copyts` turns that off. The scan looks for one before
  the frame in the streams the export reads: a step back of more than 0.1 s, a step forward of
  more than 5 s, picture and sound starting more than 5 s apart, or a picture whose timestamps
  stop short of the frame before the file's end (the scan stops at a jump forward without listing
  it). A smaller step back is left alone by both: three 20-minute clips joined have a 21 ms step
  back in the sound at each join, and are seeked exactly. A 33-bit timestamp wrap is no jump:
  FFmpeg and FFprobe both unwrap it.
- **One time limit for the whole picture.** Probe, scan and renders share `run_tool`'s 25 s,
  under the server's 30 s call limit. A scan that fails or runs out of time means no seek (the
  read from the start may still draw the picture); a seeked render that runs out of time is not
  followed by the read from the start, which could only be slower.

**The fallback is the export's own way**: no seek, plain `fps`, `trim` counted from the first
video frame, `-t` to stop a second after the frame, and the sound read when the export reads it.
It is used when the file does not start on a keyframe, the scan finds a jump or fails, no
keyframe is a second or more before the frame (the first second or so), or the first decoded
frame comes too late. It costs the decoding of
everything before the frame: about 0.03 s per second of 1080p H.264 on an M4 Max, so far into a
long clip it still runs into `run_tool`'s 25 s limit ("ffmpeg took too long", no picture).

**Cost of the seek.** Most of a first picture is the scan, which reads every byte before the
frame (some 20 times faster than decoding it). 1080p H.264 `.ts` at 8 Mb/s on an M4 Max:

| Frame             | First picture in the clip                                                          | Next pictures (scan kept)      | From the start        |
| ----------------- | ---------------------------------------------------------------------------------- | ------------------------------ | --------------------- |
| 19:50 into 20 min | 1.5 to 1.6 s (both FFmpegs)                                                        | 0.2 to 0.3 s                   | about 20 s            |
| 59:50 into 60 min | 4.1 to 4.2 s (9.0.2), 4.4 to 4.5 s (7.1.1) quiet; 6.9 to 7.2 s on 7.1.1 under load | 0.19 s (9.0.2), 0.26 s (7.1.1) | over 25 s: no picture |

A clip at camcorder rates (24 Mb/s) an hour in would take about three times as long for its
first picture, and could pass the 25 s limit (then the picture fails as before).

**The scan is kept** in the engine per file (path, size and modification time; the newest 16
files), and a new scan reads two minutes past the frame, so the next comments on the same clip
skip it. A comment further on than that scans again. The engine's memory is the only store: a
restart scans again, and nothing is written to the project.

**Not taken:** a seekable MP4 copy made on import costs 97% of the clip's size on disk, and its
own time origin gave the wrong frame for up to 70 of 120 frames until patched. A longer time
limit would hold the one render slot for 20 to 36 s and still miss a few-seconds target.

## Tests

The unit tests compare every frame of three rate pairs with the export graph's frames, bit for
bit, through the exact tie (23.976 in 30: source frame 400 is at 500.5) and the near one above,
and do the same for MPEG-TS and MPEG-PS clips whose sound starts before the picture, heard and
muted, a minute in, in the last frames, with a long keyframe gap, a timestamp wrap, a jump, a
small step back in the sound, an H.264 and an MPEG-2 file cut mid-GOP, and when the first decoded
frame comes too late, the scan fails or a seeked render runs out of time. The reference
(`reference_stills`) is the export's render graph with its sound, so it has the export's time
origin. One flat colour pins the still's RGB (Rec.709, TV range) on its own.
Golden `edit-frame-parity` does it on real footage at 9:16, 1:1 and 16:9, on a gap, zooms, an
HDR clip, MPEG-TS and MPEG-PS clips (a long keyframe gap, a wrap and a jump among them; a
20-minute 1080p `.ts` with `S7VIDEO_GOLDEN_LONG=1`), and compares loosely (SSIM ≥ 0.95) with the H.264 MP4. The H.264 comparison can't be
tight: against the encoded file a frame scores 0.96 to 1.0 and its neighbours 0.98, so only the
lossless comparison tells frames apart.

## The cache

`EditFrameService` keeps each picture in `<project>/.s7cache/frames/<32 hex>.png`, 960 px on the
long side, and prunes to the newest 200.

- **The key is what the pixels depend on** (`frameKeyParts`): canvas, frame rate, the source
  frame under the frame with its clip and zoom, whether the sound of that clip's input is heard
  (the export reads the sound when an item of the same input is unmuted, which on MPEG-TS and
  MPEG-PS can move the frame it draws; a clip used out of source order has one input per in-order
  run, as `assign_inputs` opens it), and the caption tracks. A cut or trim elsewhere
  keeps the picture. With no caption items the transcripts caption the edit and are placed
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
