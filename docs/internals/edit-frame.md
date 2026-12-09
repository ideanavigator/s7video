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
  then puts the seek back on the timestamps. Whole seconds are exact in any stream time base; a
  seek of `m` frames is not.
- **`fps=<rate>:start_time=0`, never another start.** `fps` rounds each timestamp to the edit's
  grid relative to `start_time`, converted to the source's time base first. Any start that is
  not a whole number of source ticks moves the rounding by a fraction of a tick: with
  `start_time=2.002` a 25 fps frame at 99.5005 edit frames (29.97 fps) landed on frame 99, not 100. With 0 the rounding is the export's, and `fps` counts from the container start, repeating
  the first decoded frame up to the seek (30 ms for a seek an hour in).
- **`trim=start_frame` counts from the container start**, so the segment's `source_in` becomes
  `first_grid + source_in + frames into the item`. `first_grid` is where `fps` puts the source's
  first frame when the picture starts after the file does (a 0.542 s start is frame 16 at 30 fps).

The unit tests compare every frame of three rate pairs with the export graph's frames, bit for
bit, through the exact tie (23.976 in 30: source frame 400 is at 500.5) and the near one above.
Golden `edit-frame-parity` does it on real footage at 9:16, 1:1 and 16:9, on a gap, zooms and an
HDR clip, and compares loosely (SSIM ≥ 0.95) with the H.264 MP4. The H.264 comparison can't be
tight: against the encoded file a frame scores 0.96 to 1.0 and its neighbours 0.98, so only the
lossless comparison tells frames apart.

## The cache

`EditFrameService` keeps each picture in `<project>/.s7cache/frames/<32 hex>.png`, 960 px on the
long side, and prunes to the newest 200.

- **The key is what the pixels depend on** (`frameKeyParts`): canvas, frame rate, the source
  frame under the frame with its clip and zoom, and the caption tracks. A cut or trim elsewhere
  keeps the picture. With no caption items the transcripts caption the edit and are placed
  through every cut, so then the whole video track is in the key.
- **Refusals are not cached around.** Whether the frame is inside the edit and whether a track the
  export refuses is in use are in the key, so an older picture never answers for a frame the
  engine would now refuse.
- **Read as the asset routes read:** from the real path, no link followed, and only a PNG. The
  reply is base64, so the browser can draw on it and export the result on a LAN connection too.
- `RENDER_VERSION` is in the key: raise it when the engine draws the same edit differently.
