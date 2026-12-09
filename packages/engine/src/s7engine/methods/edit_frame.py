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
re-bases timestamps after a seek, so any other source is decoded from its start as the export
decodes it, reading the sound the export reads (``origin_chain``). That costs the decoding of
everything before the frame.
"""

from __future__ import annotations

import os
import shutil
import tempfile
import threading
from fractions import Fraction
from typing import Any

from ..ffmpeg import run_tool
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


def frame_plan(plan: export.Plan, frame: int) -> tuple[export.Plan, list[export.Input], list[int | None]]:
    """The export's plan cut down to timeline frame ``frame`` alone, with its input and assignment.

    ``plan.sources`` must hold the source under the frame (none is needed in a gap).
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
    if source.steady_origin:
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


def origin_chain(plan: export.Plan, frame: int) -> str:
    """For a source decoded from its start: the line that reads its sound when the export reads it.

    FFmpeg starts an MPEG-TS or MPEG-PS file's clock at the earliest stream it reads, so the picture
    alone can start on another tick than in the export, and ``fps`` then rounds a source at another
    rate onto other frames. The export reads the sound of an input with an unmuted segment.
    """
    segment = export.segment_at(plan, frame)
    if segment is None or segment.media is None:
        return ""
    source = plan.sources[segment.media]
    if source.steady_origin or not source.has_audio:
        return ""
    _, assignment = export.assign_inputs(plan)
    index = assignment[plan.segments.index(segment)]
    heard = any(not other.muted for other, used in zip(plan.segments, assignment, strict=True) if used == index)
    return ";\n[0:a:0]anullsink" if heard else ""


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


def _frame(params: dict[str, Any], job: JobContext) -> dict[str, Any]:
    edit = params["edit"]
    frame = params["timelineFrame"]
    output = params["outputPath"]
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
    only, inputs, assignment = frame_plan(plan, frame)
    origin = origin_chain(plan, frame)

    partial = f"{output}.{os.getpid()}.{threading.get_ident()}.part"
    job.track_output(partial)
    workdir = tempfile.mkdtemp(prefix="s7frame-")
    try:
        ass_file = export.write_captions(workdir, chunks, plan, edit)
        with open(os.path.join(workdir, "frame.txt"), "w", encoding="utf-8") as file:
            file.write(export.build_graph(only, inputs, assignment, video=True, ass_file=ass_file, audio=False))
            file.write(f";\n{still_chain(plan, params.get('maxSide', DEFAULT_MAX_SIDE))}{origin}")
        run_tool(
            "ffmpeg",
            [
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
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
            cwd=workdir,
        )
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
