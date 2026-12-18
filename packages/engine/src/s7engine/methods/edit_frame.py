# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""`edit.frame`: one timeline frame of the edit as the export draws it, written as a PNG (S7V-082).

The picture comes from the export's own filter graph (``export.build_graph``) for a plan of one
frame: the segment under the frame, with its canvas fit, its zoom at that frame (a ramp frame gets
that frame's scale) and the captions of the whole edit, so nothing here can drift from the export.
A frame in a gap is the export's black. There is no audio and no encoder: the graph's frame is
converted to RGB, scaled down last (captions laid out at another size would differ) and written.

Only the seek differs. The export decodes each source from its start; this seeks to whole seconds
about a second before the frame, puts the seek back on the timestamps and lets ``fps`` round them on
the same grid (``export._grid_chain``), so sources at another rate than the edit give the same frame.

That holds only where the container keeps one time origin (``Source.steady_origin``: MP4, MOV,
Matroska, WebM). In MPEG-TS and MPEG-PS FFmpeg moves the origin with the streams it reads and
re-bases timestamps after a seek. There (S7V-117) FFmpeg keeps the file's own timestamps
(``-copyts``) and the graph subtracts the origin the export reads (``seek_plan``), seeking to a
keyframe found by one packet scan of the whole file, kept per file. The seek is only a shortcut:
whenever it could count from another frame than the export (a step back in the picture's
timestamps anywhere, a jump before the frame, a first picture later than the first packet, no
keyframe early enough, or a first decoded frame after the keyframe or too late), the source is
decoded from its start as the export decodes it, reading the sound the export reads
(``origin_chain``). That costs the decoding of everything before the frame.
"""

from __future__ import annotations

import math
import os
import re
import shutil
import tempfile
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, replace
from fractions import Fraction
from typing import Any

from ..ffmpeg import QUICK_TOOL_TIMEOUT, ToolTimedOut, run_tool, run_tool_output
from ..jobs import JobContext
from ..rpc import INVALID_PARAMS, MEDIA_ERROR, OUTPUT_ERROR, Method, RpcError
from ..zoom import Zoom, scale_at
from . import export
from ._media import PATH_SCHEMA
from .frame import _png_size

DEFAULT_MAX_SIDE = 960
MAX_SIDE = 1920
#: Seconds decoded before the frame, so ``fps`` has the frame before it whatever the source's rate.
SEEK_LEAD_SECONDS = 1
#: Steps in a stream's decode times the seek does not trust before the frame. The export lets FFmpeg
#: mend jumps in MPEG-TS and MPEG-PS files (over 10 s forward, or over 0.1 s back), which
#: ``-copyts`` turns off; a smaller step back is left alone by both. A jump this far past the frame
#: still counts: the export reads packets ahead of the frame (muxing delay, decoder threads).
JUMP_SECONDS = 5
STEP_BACK_SECONDS = Fraction(1, 10)
#: Files whose scans are kept, newest used last.
SCAN_CACHE_FILES = 16
#: The packet scan's and the first picture's own limits, so a file too big to scan in time leaves
#: the read from the start most of the picture's time.
SCAN_SECONDS = 12
#: The whole picture's time limit (probe, scan and renders), under the server's 30 s call limit;
#: each tool run keeps its own 25 s limit (``QUICK_TOOL_TIMEOUT``) inside it.
FRAME_SECONDS = 28


@dataclass(frozen=True)
class Packet:
    stream: int
    pts: Fraction | None
    dts: Fraction | None
    key: bool


@dataclass(frozen=True)
class Scan:
    """What ``seek_plan`` needs from one packet scan of a whole file, on the file's clock."""

    first_video: Packet | None
    #: The picture's keyframes before its first jump.
    keyframes: tuple[Packet, ...]
    last_video_pts: Fraction | None
    #: The decode time before the first step the seek does not trust, per stream.
    video_jump: Fraction | None
    audio_jump: Fraction | None
    #: The picture's decode times step back somewhere, by any amount: FFmpeg's MPEG-TS seek searches
    #: the whole file by timestamp and can land in a later recording that reuses the frame's times.
    video_steps_back: bool = False
    #: When the file's first decoded picture comes, which the export counts from (None: unknown).
    first_picture: Fraction | None = None


#: Kept for a file that could not be scanned or decoded in time: read from the start.
NO_SEEK = Scan(None, (), None, None, None, True)


@dataclass(frozen=True)
class SeekPlan:
    """A seek in a source without a steady origin: on the file's clock, in seconds."""

    #: The export's time origin: the earliest start of the streams it reads.
    origin: Fraction
    #: Where FFmpeg's ``-ss`` goes, past the container start (0: no seek).
    seek_from: Fraction
    #: The presentation time of the keyframe the seek goes to: the first decoded frame must not be
    #: later (a decoder that waits for a refresh to complete, or a seek that landed elsewhere).
    keyframe: Fraction | None = None


def frame_plan(
    plan: export.Plan, frame: int, seek: SeekPlan | None = None
) -> tuple[export.Plan, list[export.Input], list[int | None]]:
    """The export's plan cut down to timeline frame ``frame`` alone, with its input and assignment.

    ``plan.sources`` must hold the source under the frame (none is needed in a gap). ``seek`` is
    for a source without a steady origin; without it such a source is read from its start.
    """
    segment = export.segment_at(plan, frame)
    if segment is None:
        raise RpcError(INVALID_PARAMS, "the frame is past the end of the edit")
    if segment.media is None:
        one = export.Segment(frame, 1)
        return export.Plan(plan.rate, plan.width, plan.height, plan.total_frames, [one]), [], [None]
    local = frame - segment.timeline_start
    source = plan.sources[segment.media]
    zoom = segment.zoom and Zoom(scale_at(segment.zoom, local), segment.zoom.anchor_x, segment.zoom.anchor_y)
    if seek is not None and source.clock is not None:
        # Counted from the export's origin, on the file's own timestamps.
        grid = export.grid_at(source.clock.video_start - seek.origin, plan.rate) + segment.source_in + local
        entry = export.Input(segment.media, Fraction(0), origin=seek.origin, seek_from=seek.seek_from)
    elif source.steady_origin:
        # The frame's place on the source's grid, counted from the container start as FFmpeg's seek is.
        grid = export.first_grid(source, plan.rate) + segment.source_in + local
        entry = export.Input(segment.media, Fraction(0), max(0, int(Fraction(grid) / plan.rate) - SEEK_LEAD_SECONDS))
    else:
        # The export's own way: from the file's start, counted from the first video frame.
        grid = segment.source_in + local
        entry = export.Input(segment.media, source.video_offset + Fraction(grid + 1) / plan.rate + 1)
    one = export.Segment(frame, 1, segment.media, grid, zoom=zoom)
    only = export.Plan(plan.rate, plan.width, plan.height, plan.total_frames, [one], {segment.media: source})
    return only, [entry], [0]


def reads_sound(plan: export.Plan, frame: int) -> bool:
    """Whether the export reads the sound of the input under the frame: always for a source whose
    sound it reads even when muted (``Source.sound_when_muted``, S7V-118), otherwise when one of
    that input's items is not muted. It moves an MPEG-TS or MPEG-PS file's time origin."""
    segment = export.segment_at(plan, frame)
    if segment is None or segment.media is None or not plan.sources[segment.media].has_audio:
        return False
    if plan.sources[segment.media].sound_when_muted:
        return True
    _, assignment = export.assign_inputs(plan)
    index = assignment[plan.segments.index(segment)]
    return any(not other.muted for other, used in zip(plan.segments, assignment, strict=True) if used == index)


def export_origin(clock: export.FileClock, heard: bool) -> Fraction:
    """The export's time origin on the file's clock: FFmpeg starts an MPEG-TS or MPEG-PS input at
    the earliest start of the streams it reads, the picture and, when heard, the sound."""
    if heard and clock.audio_start is not None:
        return min(clock.video_start, clock.audio_start)
    return clock.video_start


def summarize(clock: export.FileClock, packets: list[Packet], first_picture: Fraction | None = None) -> Scan:
    """The packets of a whole-file scan reduced to what ``seek_plan`` reads."""
    last: dict[int, Fraction] = {}
    jumps: dict[int, Fraction] = {}
    steps_back = False
    first: Packet | None = None
    keyframes: list[Packet] = []
    last_pts: Fraction | None = None
    for packet in packets:
        if packet.dts is not None:
            before = last.get(packet.stream)
            if before is not None:
                step = packet.dts - before
                if packet.stream == clock.video_stream and step < 0:
                    steps_back = True
                if packet.stream not in jumps and (step > JUMP_SECONDS or step < -STEP_BACK_SECONDS):
                    jumps[packet.stream] = before
            last[packet.stream] = packet.dts
        if packet.stream != clock.video_stream:
            continue
        first = first or packet
        if packet.pts is not None:
            last_pts = packet.pts if last_pts is None else max(last_pts, packet.pts)
            if packet.key and clock.video_stream not in jumps:
                keyframes.append(packet)
    audio_jump = jumps.get(clock.audio_stream) if clock.audio_stream is not None else None
    return Scan(first, tuple(keyframes), last_pts, jumps.get(clock.video_stream), audio_jump, steps_back, first_picture)


def seek_plan(clock: export.FileClock, heard: bool, scan: Scan, want: Fraction) -> SeekPlan | None:
    """Where to seek for a frame ``want`` seconds after the export's origin, or None to read from
    the start, when the seek could count from another frame than the export does:

    - the picture's decode times step back anywhere in the file (two recordings joined, the
      second restarting its clock): the seek searches the whole file by timestamp;
    - the file does not start on a keyframe at the picture's start, or its first decoded picture
      comes later (cut mid-GOP, or at an H.264 recovery point): the export counts from the first
      frame it decodes;
    - a jump in the decode times of a stream the export reads, before the frame or just after;
    - no keyframe a second or more before the frame;
    - a picture whose timestamps stop short of the frame before the file's end.
    """
    origin = export_origin(clock, heard)
    audio = heard and clock.audio_start is not None
    if audio and abs(origin - clock.video_start) > JUMP_SECONDS:
        return None
    if scan.video_steps_back:
        return None
    first = scan.first_video
    if first is None or not first.key or first.pts != clock.video_start or scan.first_picture != clock.video_start:
        return None
    at = origin + want
    if any(jump is not None and jump <= at + JUMP_SECONDS for jump in (scan.video_jump, scan.audio_jump if audio else None)):
        return None
    last = scan.last_video_pts
    if last is None or not (last >= at or (clock.end is not None and last >= clock.end - SEEK_LEAD_SECONDS)):
        return None
    keyframe = next((packet for packet in reversed(scan.keyframes) if packet.pts is not None and packet.pts <= at - SEEK_LEAD_SECONDS), None)
    if keyframe is None or keyframe.pts is None:
        return None
    # An MPEG-TS seek lands on the keyframe after the seek point: go to this one's decode time,
    # rounded down to FFmpeg's microseconds.
    decode = keyframe.dts if keyframe.dts is not None else keyframe.pts
    seek_from = Fraction(math.floor((decode - clock.container_start) * 1_000_000), 1_000_000)
    return SeekPlan(origin, max(Fraction(0), seek_from), keyframe.pts)


def scan_packets(path: str, clock: export.FileClock, job: JobContext, timeout: float = SCAN_SECONDS) -> list[Packet]:
    """The packets of the streams the export reads, the whole file, read without decoding."""
    output = run_tool(
        "ffprobe",
        ["-v", "error", "-show_entries", "packet=stream_index,pts,dts,flags", "-of", "compact=p=0", path],
        job,
        timeout,
    )
    time_bases = {clock.video_stream: clock.video_time_base}
    if clock.audio_stream is not None and clock.audio_time_base is not None:
        time_bases[clock.audio_stream] = clock.audio_time_base

    def at(text: str | None, time_base: Fraction) -> Fraction | None:
        return int(text) * time_base if text and text.lstrip("-").isdigit() else None

    packets: list[Packet] = []
    for line in output.decode("utf-8", "replace").splitlines():
        fields = dict(part.partition("=")[::2] for part in line.split("|"))
        stream = fields.get("stream_index", "")
        time_base = time_bases.get(int(stream)) if stream.isdigit() else None
        if time_base is not None:
            packets.append(Packet(int(stream), at(fields.get("pts"), time_base), at(fields.get("dts"), time_base), fields.get("flags", "").startswith("K")))
    return packets


def first_picture(path: str, clock: export.FileClock, job: JobContext, timeout: float = SCAN_SECONDS) -> Fraction | None:
    """When the file's first decoded picture comes, on its clock (decoding up to one GOP or one
    intra refresh): the export counts from it, not from the first packet."""
    _, stderr = run_tool_output(
        "ffmpeg",
        ["-nostdin", "-hide_banner", "-loglevel", "info", "-copyts", "-i", path, "-map", f"0:{clock.video_stream}",
         "-vf", "showinfo=checksum=0", "-frames:v", "1", "-f", "null", "-"],
        job,
        timeout,
    )
    return shown_first_frame(stderr)


_SCANS: OrderedDict[tuple[str, int, int], Scan] = OrderedDict()
_SCANS_LOCK = threading.Lock()


def cached_scan(path: str, clock: export.FileClock, job: JobContext, timeout: float) -> Scan:
    """The whole file's scan and first picture, kept per file (path, size and modification time)
    for the next pictures in the clip. ``NO_SEEK`` is kept for a file whose scan fails or runs out
    of time."""
    info = os.stat(path)
    key = (path, info.st_size, info.st_mtime_ns)
    with _SCANS_LOCK:
        kept = _SCANS.get(key)
        if kept is not None:
            _SCANS.move_to_end(key)
    if kept is not None:
        return kept
    started = time.monotonic()
    try:
        scan = summarize(clock, scan_packets(path, clock, job, min(timeout, SCAN_SECONDS)))
        first = scan.first_video
        if not scan.video_steps_back and first is not None and first.key and first.pts == clock.video_start:
            left = min(timeout - (time.monotonic() - started), SCAN_SECONDS)
            if left <= 0:
                raise ToolTimedOut("ffmpeg")
            scan = replace(scan, first_picture=first_picture(path, clock, job, left))
    except RpcError as error:
        if error.code != MEDIA_ERROR and not isinstance(error, ToolTimedOut):
            raise
        if isinstance(error, ToolTimedOut) and timeout < SCAN_SECONDS:
            # Short of time from the picture's limit, not from the file: try again next time.
            return NO_SEEK
        scan = NO_SEEK
    with _SCANS_LOCK:
        _SCANS[key] = scan
        _SCANS.move_to_end(key)
        while len(_SCANS) > SCAN_CACHE_FILES:
            _SCANS.popitem(last=False)
    return scan


def origin_chain(plan: export.Plan, frame: int) -> str:
    """For a source decoded from its start: the line that reads its sound when the export reads it.

    FFmpeg starts an MPEG-TS or MPEG-PS file's clock at the earliest stream it reads, so the picture
    alone can start on another tick than in the export, and ``fps`` then rounds a source at another
    rate onto other frames. The export reads the sound of an input with an unmuted segment, and of
    one whose sound it reads even when muted (S7V-118).
    """
    segment = export.segment_at(plan, frame)
    if segment is None or segment.media is None or plan.sources[segment.media].steady_origin:
        return ""
    return ";\n[0:a:0]anullsink" if reads_sound(plan, frame) else ""


def still_size(width: int, height: int, max_side: int) -> tuple[int, int]:
    """The canvas scaled so its long side is at most ``max_side``; never enlarged."""
    long_side = max(width, height)
    if long_side <= max_side:
        return width, height

    def scaled(side: int) -> int:
        return max(1, (2 * side * max_side + long_side) // (2 * long_side))

    return scaled(width), scaled(height)


def still_chain(plan: export.Plan, max_side: int, source: str = "vout", out: str = "still") -> str:
    """The export graph's ``[vout]`` (Rec.709, TV range) as an RGB still of at most ``max_side``."""
    width, height = still_size(plan.width, plan.height, max_side)
    return (
        f"[{source}]scale={width}:{height}:flags=bicubic+accurate_rnd+full_chroma_int"
        f":in_color_matrix=bt709:in_range=tv,format=rgb24[{out}]"
    )


def _check_output(output: str) -> None:
    if not os.path.isabs(output) or not output.endswith(".png"):
        raise RpcError(INVALID_PARAMS, "invalid params at outputPath: must be an absolute .png path")
    try:
        os.makedirs(os.path.dirname(output), exist_ok=True)
    except OSError:
        raise RpcError(OUTPUT_ERROR, "the output folder cannot be created") from None


def _seek_for(plan: export.Plan, frame: int, job: JobContext, timeout: float) -> SeekPlan | None:
    """The seek for a frame of a source without a steady origin, or None (S7V-117): also when the
    scan fails, since the read from the start may still draw it."""
    segment = export.segment_at(plan, frame)
    if segment is None or segment.media is None:
        return None
    source = plan.sources[segment.media]
    if source.steady_origin or source.clock is None:
        return None
    heard = reads_sound(plan, frame)
    origin = export_origin(source.clock, heard)
    grid = export.grid_at(source.clock.video_start - origin, plan.rate) + segment.source_in + frame - segment.timeline_start
    want = Fraction(grid) / plan.rate
    if want < SEEK_LEAD_SECONDS:
        return None
    try:
        scan = cached_scan(source.path, source.clock, job, timeout)
    except OSError:
        return None
    return seek_plan(source.clock, heard, scan, want)


_TIME_BASE = re.compile(rb"config in time_base: (\d+)/(\d+)")
_FIRST_FRAME = re.compile(rb"\bn:\s*0\s+pts:\s*(-?\d+)")


def shown_first_frame(stderr: bytes) -> Fraction | None:
    """The first frame's time in ``showinfo``'s report, on the file's clock under ``-copyts``."""
    time_base, first = _TIME_BASE.search(stderr), _FIRST_FRAME.search(stderr)
    if time_base is None or first is None or int(time_base[2]) == 0:
        return None
    return int(first[1]) * Fraction(int(time_base[1]), int(time_base[2]))


def first_frame_in_time(stderr: bytes, seek: SeekPlan, grid: int, rate: Fraction) -> bool:
    """Whether the first decoded frame (``showinfo``'s report) is the seek's keyframe or before it,
    and an edit frame or more before the wanted one, so ``fps`` draws what it draws from the
    file's start."""
    first = shown_first_frame(stderr)
    if first is None or (seek.keyframe is not None and first > seek.keyframe):
        return False
    return first - seek.origin <= Fraction(grid - 1) / rate


def _draw(
    plan: export.Plan,
    frame: int,
    seek: SeekPlan | None,
    ass_file: str | None,
    max_side: int,
    partial: str,
    caps: export.Capabilities,
    job: JobContext,
    workdir: str,
    timeout: float,
) -> bool:
    """Writes the still to ``partial``; with ``seek``, False when its first decoded frame came too late."""
    only, inputs, assignment = frame_plan(plan, frame, seek)
    with open(os.path.join(workdir, "frame.txt"), "w", encoding="utf-8") as file:
        file.write(export.build_graph(only, inputs, assignment, video=True, ass_file=ass_file, audio=False))
        file.write(f";\n{still_chain(plan, max_side)}{origin_chain(plan, frame)}")
    _, stderr = run_tool_output(
        "ffmpeg",
        [
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            # `showinfo` reports at the info level.
            "info" if seek is not None else "error",
            *export.video_input_args(only, inputs),
            export.script_flag(caps),
            "frame.txt",
            "-map",
            "[still]",
            "-frames:v",
            "1",
            "-f",
            "image2",
            "-c:v",
            "png",
            # zlib level 1, as `media.frame`: faster than the default for a few more bytes.
            "-compression_level",
            "1",
            "-update",
            "1",
            "-y",
            partial,
        ],
        job,
        timeout,
        cwd=workdir,
    )
    return seek is None or first_frame_in_time(stderr, seek, only.segments[0].source_in, plan.rate)


def _frame(params: dict[str, Any], job: JobContext) -> dict[str, Any]:
    edit = params["edit"]
    frame = params["timelineFrame"]
    output = params["outputPath"]
    deadline = time.monotonic() + FRAME_SECONDS

    def remaining() -> float:
        """The next tool run's limit: its own 25 s, inside what is left of the picture's."""
        left = deadline - time.monotonic()
        if left <= 0:
            raise ToolTimedOut("ffmpeg")
        return min(left, QUICK_TOOL_TIMEOUT)

    plan = export.checked_plan(params)
    segment = export.segment_at(plan, frame)
    if segment is None:
        raise RpcError(INVALID_PARAMS, "the frame is past the end of the edit")
    _check_output(output)
    chunks = export.export_chunks(edit, plan, params)
    caps = export.capabilities(job)
    if chunks:
        export._require(caps.libass, "libass", "to draw captions")
    # Only the source under the frame is read; the captions come from the whole plan.
    under = export.Plan(plan.rate, plan.width, plan.height, plan.total_frames, [segment])
    export.probe_sources(under, edit, params["projectDir"], job, caps)
    plan.sources = under.sources
    seek = _seek_for(plan, frame, job, remaining())
    max_side = params.get("maxSide", DEFAULT_MAX_SIDE)

    partial = f"{output}.{os.getpid()}.{threading.get_ident()}.part"
    job.track_output(partial)
    workdir = tempfile.mkdtemp(prefix="s7frame-")
    try:
        ass_file = export.write_captions(workdir, chunks, plan, edit)
        drawn = False
        if seek is not None:
            try:
                drawn = _draw(plan, frame, seek, ass_file, max_side, partial, caps, job, workdir, remaining())
            except ToolTimedOut:
                # The read from the start can only be slower.
                raise
            except RpcError as error:
                if error.code != MEDIA_ERROR:
                    raise
        if not drawn:
            # A picture from the seek must not stand in for one the read from the start can't draw.
            if os.path.exists(partial):
                os.remove(partial)
            _draw(plan, frame, None, ass_file, max_side, partial, caps, job, workdir, remaining())
        if not os.path.exists(partial) or os.path.getsize(partial) == 0:
            job.discard_outputs()
            raise RpcError(MEDIA_ERROR, "the video ends before this frame")
        os.replace(partial, output)
        job.keep_output(partial)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    width, height = _png_size(output)
    return {"path": output, "timelineFrame": frame, "width": width, "height": height}


METHOD = Method(
    "edit.frame",
    _frame,
    {
        "type": "object",
        "additionalProperties": False,
        "required": ["edit", "projectDir", "timelineFrame", "outputPath"],
        "properties": {
            "edit": {"type": "object"},
            "projectDir": PATH_SCHEMA,
            "timelineFrame": {"type": "integer", "minimum": 0, "maximum": 100_000_000},
            "outputPath": PATH_SCHEMA,
            #: The picture's long side in pixels; a smaller canvas is not enlarged.
            "maxSide": {"type": "integer", "minimum": 16, "maximum": MAX_SIDE},
            # The clips' cached transcripts, used as `export.render` uses them (S7V-046).
            "transcripts": export.TRANSCRIPTS_SCHEMA,
        },
    },
)
