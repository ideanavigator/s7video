# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""`export.render`: ``edit.json`` → an MP4 with burned-in captions, as a job (S7V-028, ADR-007).

Three FFmpeg runs, all cancellable and reporting progress:

1. **measure**: the edit's audio mix alone through ``ebur128``, for its integrated loudness (the
   voice joined from the video track, plus sound effects and music, S7V-036 ``mix.py``);
2. **render**: one pass that trims and joins the original sources frame-exactly, fades the audio
   for 10 ms on each side of every join (inside the kept range, so no cut moves), zooms the items
   that have a punch-in (S7V-037, ``zoom.py``), applies one fixed gain to −14 LUFS with a limiter
   only at the ceiling, burns the captions in with libass in the edit's look after the zoom, so
   captions never zoom, and encodes with ``h264_videotoolbox`` + AAC into an MP4 with ``+faststart``;
3. **check**: ``ebur128`` on the finished file, so the result reports what was really written.

Frames: each source goes through ``fps=<edit rate>`` first, so frame ``n`` of the filter stream is
document frame ``n`` (VFR sources are mapped by their timestamps) and ``trim`` cuts on frame
counts. Audio is cut on the same timestamps and padded or trimmed to the exact sample count of the
cumulative frame boundaries, so audio and video never drift apart.

The render writes ``<output>.part`` and renames it on success; a cancel or failure deletes it.
"""

from __future__ import annotations

import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path
from typing import Any

from .. import captions_ass, captions_from_words, mix, timebase
from ..edit_schema import validate_edit_document
from ..ffmpeg import _tool_env, ffprobe_json, run_tool, tool_path
from ..jobs import Cancelled, JobContext
from ..rpc import FILE_NOT_FOUND, INVALID_PARAMS, MEDIA_ERROR, MISSING_TOOL, OUTPUT_ERROR, Method, RpcError
from ..zoom import Zoom, filters as zoom_filters, ramp_parts
from ._media import PATH_SCHEMA, media_file

SAMPLE_RATE = 48_000
TARGET_LUFS = -14.0
# Below this the mix is silence or room noise: leave it as it is rather than lift the noise floor.
QUIET_LUFS = -50.0
MAX_GAIN_DB = 30.0
# Sample-peak ceiling; 0.5 dB under the −1.0 dBTP target leaves room for inter-sample peaks.
LIMIT_DBFS = -1.5
FADE_SECONDS = Fraction(1, 100)
HDR_TRANSFERS = {"smpte2084", "arib-std-b67"}
#: FFprobe's names for the demuxers `edit.frame`'s seek is proven on (``Source.steady_origin``).
STEADY_ORIGIN_FORMATS = {"mov,mp4,m4a,3gp,3g2,mj2", "matroska,webm"}
#: MPEG-TS and MPEG-PS: reading the sound moves FFmpeg's time origin, and so the picture (S7V-118).
#: AVI and MXF have no steady origin either, but muting did not move their picture.
SOUND_ORIGIN_FORMATS = {"mpegts", "mpeg"}
REFERENCE_BITRATE = 12_000_000  # 1080×1920 at 30 fps; scaled by pixels per second.

_STAGES = (("measure", 0.0, 0.1), ("render", 0.1, 0.97), ("check", 0.97, 1.0))


# --- Capabilities ------------------------------------------------------------------------------


@dataclass(frozen=True)
class Capabilities:
    libass: bool
    videotoolbox: bool
    zscale: bool
    major: int
    #: Codecs this FFmpeg can decode as sound.
    audio_decoders: frozenset[str] = frozenset()


_CAPABILITIES: dict[tuple[str, int], Capabilities] = {}
_CAPABILITIES_LOCK = threading.Lock()


def capabilities(job: JobContext) -> Capabilities:
    """What the developer's (or the bundled) FFmpeg can do, read once per binary."""
    path = tool_path("ffmpeg")
    key = (path, os.stat(path).st_mtime_ns)
    with _CAPABILITIES_LOCK:
        if key in _CAPABILITIES:
            return _CAPABILITIES[key]
    filters = run_tool("ffmpeg", ["-hide_banner", "-filters"], job).decode(errors="replace")
    encoders = run_tool("ffmpeg", ["-hide_banner", "-encoders"], job).decode(errors="replace")
    version = run_tool("ffmpeg", ["-hide_banner", "-version"], job).decode(errors="replace")
    decoders = run_tool("ffmpeg", ["-hide_banner", "-decoders"], job).decode(errors="replace")
    match = re.search(r"ffmpeg version n?(\d+)", version)

    def has_filter(name: str) -> bool:
        return re.search(rf"^\s*\S+\s+{name}\s", filters, re.MULTILINE) is not None

    found = Capabilities(
        libass=has_filter("subtitles"),
        videotoolbox=re.search(r"^\s*V\S*\s+h264_videotoolbox\s", encoders, re.MULTILINE) is not None,
        zscale=has_filter("zscale") and has_filter("tonemap"),
        major=int(match.group(1)) if match else 0,
        audio_decoders=audio_decoders(decoders),
    )
    with _CAPABILITIES_LOCK:
        _CAPABILITIES[key] = found
    return found


def audio_decoders(listing: str) -> frozenset[str]:
    """The codecs ``ffmpeg -decoders`` can decode as sound: a decoder named after another codec
    says so (``mp3float ... (codec mp3)``)."""
    found = set()
    for line in listing.splitlines():
        match = re.match(r"^\s*A\S{5}\s+(\S+)\s.*?(?:\(codec (\S+)\))?\s*$", line)
        if match and match.group(1) != "=":
            found.add(match.group(2) or match.group(1))
    return frozenset(found)


def _require(present: bool, feature: str, purpose: str) -> None:
    if not present:
        raise RpcError(MISSING_TOOL, f"ffmpeg has no {feature}, which is needed {purpose}", {"tool": "ffmpeg", "feature": feature})


# --- The plan ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class FileClock:
    """A source without a steady origin, as its file times it: seconds on the file's own clock."""

    container_start: Fraction
    video_start: Fraction
    #: Absolute stream indexes of the first video and audio streams, which the export reads.
    video_stream: int
    video_time_base: Fraction
    audio_start: Fraction | None = None
    audio_stream: int | None = None
    audio_time_base: Fraction | None = None
    #: Where the file ends, as FFprobe estimates it from the last timestamps; None when unknown.
    end: Fraction | None = None


@dataclass(frozen=True)
class Source:
    path: str
    #: Seconds from the container start (FFmpeg's time origin) to the first video frame.
    video_offset: Fraction
    has_audio: bool
    hdr: bool
    #: No colour matrix tag: read as Rec.709 (media-standards.md), not swscale's BT.601 default.
    untagged_matrix: bool = False
    #: The container keeps one time origin whichever streams are read and through a seek (MP4, MOV,
    #: Matroska, WebM). MPEG-TS and MPEG-PS do not, so `edit.frame` seeks the others on the file's
    #: own timestamps (``clock``), or reads them from the start.
    steady_origin: bool = False
    #: Without a steady origin: the stream starts `edit.frame`'s seek needs (S7V-117).
    clock: FileClock | None = None
    #: The export reads the sound even when every item is muted, so muting can't move the picture
    #: (S7V-118): MPEG-TS or MPEG-PS whose first sound stream this FFmpeg can decode.
    sound_when_muted: bool = False


@dataclass(frozen=True)
class Segment:
    """One stretch of the output: a source range, or black and silence for a gap."""

    timeline_start: int
    frames: int
    media: str | None = None
    source_in: int = 0
    gain_db: float = 0.0
    muted: bool = False
    zoom: Zoom | None = None


@dataclass
class Plan:
    rate: Fraction
    width: int
    height: int
    total_frames: int
    segments: list[Segment]
    sources: dict[str, Source] = field(default_factory=dict)
    #: Sound effects and music that play, in track order (S7V-036).
    audio: list[mix.AudioItem] = field(default_factory=list)

    def sample_at(self, frame: int) -> int:
        """The audio sample where timeline frame ``frame`` starts; cumulative, so it never drifts."""
        return mix.sample_at(frame, self.rate)


def _unsupported(what: str) -> RpcError:
    return RpcError(INVALID_PARAMS, f"export cannot draw {what} yet")


def timeline_plan(edit: dict[str, Any], width: int, height: int) -> Plan:
    """The first video track's segments, with black gaps between items, and the sound effect and
    music items that play over them; refuses nothing, so "Export for editors" can take its
    captions from the same chunks as the MP4 (S7V-040)."""
    rate = timebase.from_rational(edit["fps"])
    video_tracks = [track for track in edit["tracks"] if track["kind"] == "video"]
    items = sorted(video_tracks[0]["items"], key=lambda item: item["start"]) if video_tracks else []
    segments: list[Segment] = []
    at = 0
    for item in items:
        if item["start"] > at:
            segments.append(Segment(at, item["start"] - at))
        segments.append(
            Segment(
                timeline_start=item["start"],
                frames=item["duration"],
                media=item["media"],
                source_in=item["in"],
                gain_db=float(item.get("gainDb", 0.0)),
                muted=bool(item.get("muted")) or bool(video_tracks[0].get("muted")),
                zoom=Zoom.from_edit(item.get("zoom")),
            )
        )
        at = item["start"] + item["duration"]
    return Plan(rate, width, height, at, segments, audio=mix.audio_items(edit, at))


def plan_segments(edit: dict[str, Any], width: int, height: int) -> Plan:
    """``timeline_plan``, refusing what the render cannot draw yet."""
    video_tracks = [track for track in edit["tracks"] if track["kind"] == "video"]
    for track in video_tracks[1:]:
        if track["items"] and not track.get("muted"):
            raise _unsupported("a second video track")
    for track in edit["tracks"]:
        if track["kind"] == "overlay" and track["items"] and not track.get("muted"):
            raise _unsupported(f"{track['kind']} tracks")
    if not video_tracks or not video_tracks[0]["items"]:
        raise RpcError(INVALID_PARAMS, "the edit has no video to export")
    media = {entry["id"]: entry for entry in edit["media"]}
    for item in video_tracks[0]["items"]:
        if media[item["media"]]["kind"] != "video" or not media[item["media"]]["probe"].get("hasVideo"):
            raise _unsupported("an image or audio file on the video track")
    plan = timeline_plan(edit, width, height)
    for entry in plan.audio:
        source = media[entry.media]
        if source["kind"] == "image" or not source["probe"].get("hasAudio"):
            raise RpcError(INVALID_PARAMS, f'media "{entry.media}" on a sound track has no sound')
    return plan


def _checked_style(style_id: str) -> str:
    try:
        captions_ass.load_style(style_id)
    except captions_ass.CaptionStyleError as error:
        raise RpcError(INVALID_PARAMS, str(error)) from None
    return style_id


def caption_items(edit: dict[str, Any]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for track in edit["tracks"]:
        if track["kind"] != "caption" or track.get("muted"):
            continue
        for item in track["items"]:
            _checked_style(item.get("style") or track.get("style") or captions_ass.DEFAULT_STYLE)
            items.append(item)
    return items


def _shown_caption_tracks(edit: dict[str, Any]) -> list[dict[str, Any]]:
    tracks = [track for track in edit["tracks"] if track["kind"] == "caption" and not track.get("muted")]
    return [track for track in tracks if track["items"]] or tracks


def caption_style(edit: dict[str, Any]) -> str:
    """The edit's one caption look (S7V-037): the style of the first shown caption track with items,
    else of a caption track that names one (the transcript track before its clips have words)."""
    shown = _shown_caption_tracks(edit)
    style = next((track["style"] for track in shown if track.get("style")), captions_ass.DEFAULT_STYLE)
    return _checked_style(style)


def caption_custom(edit: dict[str, Any]) -> dict[str, Any] | None:
    """The user's colours, size and place on top of that look (S7V-099), by the same rule; ``None``
    when no track has any, so an edit from before them draws exactly as it did."""
    return next((track["custom"] for track in _shown_caption_tracks(edit) if track.get("custom")), None)


def has_caption_items(edit: dict[str, Any]) -> bool:
    """Any caption item, even on a muted track: a muted caption track means no captions."""
    return any(track["items"] for track in edit["tracks"] if track["kind"] == "caption")


def export_chunks(edit: dict[str, Any], plan: Plan, params: dict[str, Any]) -> list[captions_ass.Chunk]:
    """The edit's caption items win; with none, the clips' transcripts give the captions (S7V-046).

    Either way they are chunked by the rules of the edit's look (``caption_style``).
    """
    style = caption_style(edit)
    if has_caption_items(edit) or not params.get("transcripts"):
        return captions_ass.caption_chunks(caption_items(edit), plan.rate, plan.total_frames, style)
    transcripts = {entry["media"]: entry for entry in params["transcripts"]}
    return captions_from_words.transcript_chunks(plan.segments, transcripts, plan.rate, plan.total_frames, style)


# --- Filter graph ------------------------------------------------------------------------------


@dataclass(frozen=True)
class Input:
    media: str
    #: Seconds of the file to read; the decoder stops after the last frame any segment needs.
    read_seconds: Fraction
    #: `edit.frame` only: whole seconds to seek before decoding. The graph then counts frames from
    #: the container start, not from the first video frame (``first_grid``).
    seek_seconds: int | None = None
    #: `edit.frame` on a source without a steady origin (S7V-117): FFmpeg keeps the file's own
    #: timestamps (`-copyts`) and seeks ``seek_from`` seconds past the container start; the graph
    #: subtracts ``origin``, the export's time origin on the file's clock, and counts from it.
    origin: Fraction | None = None
    seek_from: Fraction = Fraction(0)


def assign_inputs(plan: Plan) -> tuple[list[Input], list[int | None]]:
    """One input per in-order run of a source; going back in a source opens it again.

    Branches of one input share its decoder through ``split``, which buffers every frame a later
    branch needs before the current branch ends. In source order nothing waits; out of order a
    whole stretch of decoded frames would sit in memory.
    """
    inputs: list[Input] = []
    reach: list[int] = []
    current: dict[str, int] = {}
    assignment: list[int | None] = []
    for segment in plan.segments:
        if segment.media is None:
            assignment.append(None)
            continue
        index = current.get(segment.media)
        if index is None or segment.source_in < reach[index]:
            index = len(inputs)
            inputs.append(Input(segment.media, Fraction(0)))
            reach.append(0)
            current[segment.media] = index
        reach[index] = segment.source_in + segment.frames
        assignment.append(index)
    for index, entry in enumerate(inputs):
        offset = plan.sources[entry.media].video_offset if entry.media in plan.sources else Fraction(0)
        inputs[index] = Input(entry.media, offset + Fraction(reach[index]) / plan.rate + 1)
    return inputs, assignment


def segment_at(plan: Plan, frame: int) -> Segment | None:
    """The segment that draws timeline frame ``frame``; none past the end."""
    return next((s for s in plan.segments if s.timeline_start <= frame < s.timeline_start + s.frames), None)


def first_grid(source: Source, rate: Fraction) -> int:
    """Where ``fps`` puts the source's first frame, in frames at ``rate`` from the container start:
    its rounding (to nearest, halves up). A segment's ``source_in`` counts from this frame."""
    return grid_at(source.video_offset, rate)


def grid_at(offset: Fraction, rate: Fraction) -> int:
    """Where ``fps`` puts a first frame ``offset`` seconds after the time origin, in frames at ``rate``."""
    return math.floor(offset * rate + Fraction(1, 2))


def _rate(value: Fraction) -> str:
    return f"{value.numerator}/{value.denominator}"


def _seconds(value: Fraction) -> str:
    return timebase.decimal_seconds(value)


def _canvas_chain(plan: Plan, source: Source | None) -> str:
    tonemap = (
        "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,"
        "zscale=t=bt709:m=bt709:r=tv,"
        if source is not None and source.hdr
        else ""
    )
    untagged = ":in_color_matrix=bt709" if source is not None and source.untagged_matrix and not source.hdr else ""
    return (
        f"{tonemap}scale={plan.width}:{plan.height}:force_original_aspect_ratio=increase{untagged}"
        f":out_color_matrix=bt709:out_range=tv,crop={plan.width}:{plan.height}"
    )


def _still_zoom(plan: Plan, punch_in: Zoom, scale: float) -> str:
    # The zoom works on the canvas-sized frame, so its anchor is a point of what the viewer sees.
    return zoom_filters(plan.width, plan.height, scale, punch_in.anchor_x, punch_in.anchor_y)


def _video_chain(plan: Plan, source: Source | None, punch_in: Zoom | None = None) -> str:
    zoomed = _still_zoom(plan, punch_in, punch_in.scale) if punch_in is not None else ""
    return f"{_canvas_chain(plan, source)},{zoomed + ',' if zoomed else ''}setsar=1,format=yuv420p"


def _ramp_chains(plan: Plan, source: Source | None, punch_in: Zoom, position: int, head: str, frames: int) -> list[str]:
    """A ramped zoom, one still zoom per ramp frame, split and joined again inside the segment, so
    its sound and its joins with the other segments are those of any other segment."""
    parts = ramp_parts(punch_in, frames)
    branches = "".join(f"[r{position}p{index}]" for index in range(len(parts)))
    chains = [f"{head}{_canvas_chain(plan, source)},split={len(parts)}{branches}"]
    for index, part in enumerate(parts):
        zoomed = _still_zoom(plan, punch_in, part.scale) or "null"
        chains.append(
            f"[r{position}p{index}]trim=start_frame={part.start}:end_frame={part.end},setpts=PTS-STARTPTS,"
            f"{zoomed},setsar=1,format=yuv420p[z{position}p{index}]"
        )
    joined = "".join(f"[z{position}p{index}]" for index in range(len(parts)))
    chains.append(f"{joined}concat=n={len(parts)}:v=1:a=0,setsar=1,format=yuv420p[vs{position}]")
    return chains


def _audio_chain(samples: int, segment: Segment) -> str:
    fade = min(round(FADE_SECONDS * SAMPLE_RATE), samples // 2)
    gain = f"volume={segment.gain_db}dB," if segment.gain_db else ""
    fades = f",afade=t=in:ns={fade},afade=t=out:ss={samples - fade}:ns={fade}" if fade > 0 else ""
    return (
        f"asetpts=PTS-STARTPTS,{gain}aformat=sample_rates={SAMPLE_RATE}:channel_layouts=stereo,"
        f"apad=whole_len={samples},atrim=end_sample={samples}{fades}"
    )


def _grid_chain(plan: Plan, entry: Input) -> str:
    """Source frames onto the edit's frame grid. A seeked input (``edit.frame``) keeps the export's
    grid: the seek is whole seconds, so putting it back on the timestamps is exact in any time
    base, and ``start_time=0`` makes ``fps`` round them as the export's does (any other start moves
    its rounding by a fraction of a source tick) and count from the container start, repeating
    the first decoded frame up to the seek."""
    if entry.origin is not None:
        # `showinfo` reports the first decoded frame, which `edit.frame` checks. The origin is a
        # whole number of ticks of the file's clock, so `round` makes the subtraction exact.
        origin = entry.origin
        return (
            f"showinfo=checksum=0,setpts=PTS-round({origin.numerator}/{origin.denominator}/TB),"
            f"fps={_rate(plan.rate)}:start_time=0"
        )
    if entry.seek_seconds is None:
        return f"fps={_rate(plan.rate)}"
    restore = f"setpts=PTS+{entry.seek_seconds}/TB," if entry.seek_seconds else ""
    return f"{restore}fps={_rate(plan.rate)}:start_time=0"


def build_graph(
    plan: Plan,
    inputs: list[Input],
    assignment: list[int | None],
    *,
    video: bool,
    ass_file: str | None,
    audio: bool = True,
) -> str:
    """The filter graph; ``video=False`` gives the audio mix alone, for the loudness measurement,
    and ``audio=False`` the picture alone, for ``edit.frame``.

    Outputs ``[vout]`` (when ``video``) and ``[amix]``, the mix before the loudness gain. Sound
    effects and music read the inputs after ``inputs``, one each, in ``plan.audio`` order. Output
    frames are numbered from the first segment's ``timeline_start``: 0 for an export, and the
    frame itself for ``edit.frame``'s one-frame plan, so its captions are that frame's.
    """
    chains: list[str] = []
    uses: dict[int, list[int]] = {}
    for position, index in enumerate(assignment):
        if index is not None:
            uses.setdefault(index, []).append(position)
    for index, positions in uses.items():
        source = plan.sources[inputs[index].media]
        count = len(positions)
        if video:
            labels = "".join(f"[v{position}]" for position in positions)
            chains.append(f"[{index}:v:0]{_grid_chain(plan, inputs[index])},split={count}{labels}")
        audible = [position for position in positions if not plan.segments[position].muted]
        if audio and source.has_audio and audible:
            labels = "".join(f"[a{position}]" for position in audible)
            chains.append(f"[{index}:a:0]aresample={SAMPLE_RATE},asplit={len(audible)}{labels}")
        elif video and audio and source.sound_when_muted:
            # FFmpeg starts an MPEG-TS or MPEG-PS input's clock at the earliest stream it reads, so
            # reading the picture alone would move `fps`'s rounding: muted, the sound is read too
            # and dropped (S7V-118).
            chains.append(f"[{index}:a:0]anullsink")
    joined: list[str] = []
    for position, segment in enumerate(plan.segments):
        samples = plan.sample_at(segment.timeline_start + segment.frames) - plan.sample_at(segment.timeline_start)
        index = assignment[position]
        source = plan.sources[segment.media] if segment.media is not None else None
        if video:
            if index is None:
                chains.append(
                    f"color=c=black:s={plan.width}x{plan.height}:r={_rate(plan.rate)},"
                    f"trim=end_frame={segment.frames},format=yuv420p[vs{position}]"
                )
            else:
                head = (
                    f"[v{position}]trim=start_frame={segment.source_in}:end_frame={segment.source_in + segment.frames},"
                    "setpts=PTS-STARTPTS,"
                )
                if segment.zoom is not None and segment.zoom.ramp_frames > 0:
                    chains += _ramp_chains(plan, source, segment.zoom, position, head, segment.frames)
                else:
                    chains.append(f"{head}{_video_chain(plan, source, segment.zoom)}[vs{position}]")
        if not audio:
            pass  # The picture alone.
        elif source is not None and source.has_audio and not segment.muted:
            start = source.video_offset + Fraction(segment.source_in) / plan.rate
            end = start + Fraction(segment.frames) / plan.rate
            chains.append(
                f"[a{position}]atrim=start={_seconds(start)}:end={_seconds(end)},{_audio_chain(samples, segment)}[as{position}]"
            )
        else:
            chains.append(
                f"anullsrc=r={SAMPLE_RATE}:cl=stereo,atrim=end_sample={samples},aformat=sample_fmts=fltp[as{position}]"
            )
        joined.append((f"[vs{position}]" if video else "") + (f"[as{position}]" if audio else ""))
    count = len(plan.segments)
    voice = ("[voice]" if plan.audio else "[amix]") if audio else ""
    first = plan.segments[0].timeline_start if plan.segments else 0
    number = f"N+{first}" if first else "N"
    if video:
        chains.append(f"{''.join(joined)}concat=n={count}:v=1:a={1 if audio else 0}[vcat]{voice}")
        captions = f"subtitles=filename={ass_file}:fontsdir=fonts," if ass_file else ""
        # concat hands out microsecond timestamps with no frame duration, and the MP4 muxer then
        # drops the last frame of some sources: renumber on the edit's own time base. The tags go
        # on the frames, since the encoder takes colour from them, not from the output flags.
        chains.append(
            f"[vcat]settb=expr={plan.rate.denominator}/{plan.rate.numerator},setpts={number},{captions}"
            "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,format=yuv420p[vout]"
        )
    else:
        chains.append(f"{''.join(joined)}concat=n={count}:v=0:a=1{voice}")
    if audio and plan.audio:
        chains += mix.mix_chains(plan.audio, len(inputs), plan.rate, plan.total_frames)
    return ";\n".join(chains)


# --- Loudness ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Gain:
    measured_lufs: float
    gain_db: float


def fixed_gain(measured_lufs: float) -> Gain:
    """One constant gain to −14 LUFS; quiet or silent mixes are left alone."""
    if not math.isfinite(measured_lufs) or measured_lufs <= QUIET_LUFS:
        return Gain(measured_lufs, 0.0)
    gain = max(-MAX_GAIN_DB, min(MAX_GAIN_DB, TARGET_LUFS - measured_lufs))
    return Gain(measured_lufs, round(gain, 2))


def loudness_chain(gain: Gain) -> str:
    limit = 10 ** (LIMIT_DBFS / 20)
    volume = f"volume={gain.gain_db}dB," if gain.gain_db else ""
    # level=0: no auto-levelling (it would pump); latency=1: compensates the attack lookahead, so the
    # limiter adds no delay and sync holds.
    return f"{volume}alimiter=limit={limit:.4f}:level=0:latency=1:attack=5:release=50"


_SUMMARY = re.compile(r"Summary:(.*)", re.DOTALL)


def parse_ebur128(stderr: str) -> tuple[float, float]:
    """Integrated loudness and true peak from FFmpeg's ``ebur128`` summary."""
    match = _SUMMARY.search(stderr)
    if match is None:
        raise RpcError(MEDIA_ERROR, "the loudness measurement failed")
    summary = match.group(1)

    def grab(label: str) -> float:
        found = re.search(rf"{label}:\s+(-?[0-9.]+|-inf)\s", summary)
        if found is None:
            raise RpcError(MEDIA_ERROR, "the loudness measurement failed")
        return float(found.group(1))

    return grab("I"), grab("Peak")


# --- Running FFmpeg ----------------------------------------------------------------------------


def parse_progress(line: str, total_seconds: Fraction) -> float | None:
    """A ``-progress`` line → 0..1 of the output written, or None for other keys."""
    key, _, value = line.strip().partition("=")
    if key not in ("out_time_us", "out_time_ms") or not value.lstrip("-").isdigit() or total_seconds <= 0:
        return None
    # FFmpeg's out_time_ms is microseconds too (a long-standing misnomer).
    return max(0.0, min(1.0, float(Fraction(int(value), 1_000_000) / total_seconds)))


@dataclass
class _Run:
    stderr_tail: str
    returncode: int


def _ffmpeg(args: list[str], job: JobContext, cwd: str, total_seconds: Fraction, report: Callable[[float], None]) -> _Run:
    """Runs FFmpeg with ``-progress pipe:1``; a cancel kills this process (and only this one)."""
    process = subprocess.Popen(
        [tool_path("ffmpeg"), "-nostdin", "-hide_banner", "-nostats", "-progress", "pipe:1", "-stats_period", "0.25", *args],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=cwd,
        env=_tool_env(),
    )
    stop = process.kill
    job.on_cancel(stop)
    tail: list[str] = []

    def drain() -> None:
        assert process.stderr is not None
        kept = 0
        for raw in process.stderr:
            line = raw.decode(errors="replace")
            tail.append(line)
            kept += len(line)
            while kept > 65_536 and len(tail) > 1:
                kept -= len(tail.pop(0))

    reader = threading.Thread(target=drain, name="s7engine-ffmpeg-stderr", daemon=True)
    reader.start()
    try:
        assert process.stdout is not None
        for raw in process.stdout:
            value = parse_progress(raw.decode(errors="replace"), total_seconds)
            if value is not None and not job.cancelled:
                report(value)
        process.wait()
        reader.join()
    finally:
        job.remove_on_cancel(stop)
        if process.poll() is None:
            process.kill()
            process.wait()
    if job.cancelled:
        raise Cancelled()
    return _Run("".join(tail), process.returncode)


def _failed(run: _Run, what: str) -> RpcError:
    if "No space left on device" in run.stderr_tail:
        return RpcError(OUTPUT_ERROR, "there is not enough free disk space for the export")
    return RpcError(MEDIA_ERROR, f"ffmpeg could not {what}")


# --- The method --------------------------------------------------------------------------------


def _probe_source(path: str, job: JobContext) -> Source:
    info = ffprobe_json(
        [
            "-show_entries",
            "format=start_time,format_name,duration:stream=index,codec_type,codec_name,sample_rate,channels,start_pts,"
            "time_base,color_transfer,color_space"
            ":stream_disposition=attached_pic",
            path,
        ],
        job,
    )
    streams = info.get("streams") or []
    video = next(
        (s for s in streams if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")),
        None,
    )
    if video is None:
        raise RpcError(MEDIA_ERROR, "a video in the edit has no video stream")
    time_base = timebase.parse_rational(video.get("time_base")) or Fraction(0)
    try:
        container_start = Fraction((info.get("format") or {}).get("start_time") or "0")
        video_start = int(video.get("start_pts") or 0) * time_base
    except (TypeError, ValueError):
        container_start = video_start = Fraction(0)
    format_name = (info.get("format") or {}).get("format_name")
    steady = format_name in STEADY_ORIGIN_FORMATS
    sound = next((s for s in streams if s.get("codec_type") == "audio"), None)
    return Source(
        path=path,
        video_offset=max(Fraction(0), video_start - container_start),
        has_audio=any(s.get("codec_type") == "audio" for s in streams),
        hdr=video.get("color_transfer") in HDR_TRANSFERS,
        untagged_matrix=video.get("color_space") in (None, "", "unknown"),
        steady_origin=steady,
        clock=None if steady else _file_clock(info, video, streams),
        sound_when_muted=format_name in SOUND_ORIGIN_FORMATS and sound is not None and readable_sound(sound, capabilities(job)),
    )


def readable_sound(stream: dict[str, Any], caps: Capabilities) -> bool:
    """Whether FFmpeg can decode a sound stream as FFprobe reports it: a known codec with a decoder
    here, and a sample rate and channels (an empty or garbled track has neither). Reading one it
    can't would fail the whole run."""
    try:
        return stream.get("codec_name") in caps.audio_decoders and int(stream.get("sample_rate") or 0) > 0 and int(stream.get("channels") or 0) > 0
    except (TypeError, ValueError):
        return False


def _stream_start(stream: dict[str, Any]) -> Fraction | None:
    time_base = timebase.parse_rational(stream.get("time_base"))
    try:
        return int(stream["start_pts"]) * time_base if time_base else None
    except (KeyError, TypeError, ValueError):
        return None


def _file_clock(info: dict[str, Any], video: dict[str, Any], streams: list[dict[str, Any]]) -> FileClock | None:
    """The starts of the streams the export reads, on the file's clock; none when one is unknown, or
    when the file has more than one picture (FFmpeg's seek could search another stream's times)."""
    pictures = [s for s in streams if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")]
    if len(pictures) > 1:
        return None
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    video_start = _stream_start(video)
    audio_start = _stream_start(audio) if audio is not None else None
    try:
        container_start = Fraction((info.get("format") or {})["start_time"])
    except (KeyError, TypeError, ValueError):
        return None
    if video_start is None or (audio is not None and audio_start is None):
        return None
    try:
        end: Fraction | None = container_start + Fraction((info.get("format") or {})["duration"])
    except (KeyError, TypeError, ValueError):
        end = None
    return FileClock(
        container_start,
        video_start,
        int(video["index"]),
        timebase.parse_rational(video.get("time_base")) or Fraction(0),
        audio_start,
        int(audio["index"]) if audio is not None else None,
        timebase.parse_rational(audio.get("time_base")) if audio is not None else None,
        end,
    )


def _media_path(entry: dict[str, Any], project_dir: str) -> str:
    if entry.get("reference") is not None:
        path = entry["reference"]
    else:
        root = os.path.realpath(project_dir)
        path = os.path.realpath(os.path.join(root, entry["path"]))
        if os.path.commonpath([root, path]) != root:
            raise RpcError(INVALID_PARAMS, f'media "{entry["id"]}" is outside the project')
    try:
        media_file(path)
    except RpcError:
        raise RpcError(FILE_NOT_FOUND, f'media "{entry["id"]}" is missing') from None
    return path


def _bitrate(plan: Plan) -> int:
    pixels = plan.width * plan.height * plan.rate
    value = REFERENCE_BITRATE * pixels / (1080 * 1920 * 30)
    return int(max(2_000_000, min(40_000_000, value)))


def _check_output(output: str, plan: Plan) -> str:
    if not os.path.isabs(output) or not output.endswith(".mp4"):
        raise RpcError(INVALID_PARAMS, "invalid params at outputPath: must be an absolute .mp4 path")
    folder = os.path.dirname(output)
    if not os.path.isdir(folder):
        raise RpcError(OUTPUT_ERROR, "the exports folder does not exist")
    if os.path.exists(output):
        raise RpcError(OUTPUT_ERROR, "an export with this name already exists")
    if os.path.exists(f"{output}.part"):
        raise RpcError(OUTPUT_ERROR, "an export with this name is already being written")
    seconds = Fraction(plan.total_frames) / plan.rate
    needed = (_bitrate(plan) + 256_000) * seconds / 8 * Fraction(5, 4)
    if shutil.disk_usage(folder).free < needed:
        raise RpcError(OUTPUT_ERROR, "there is not enough free disk space for the export")
    return f"{output}.part"


def _stage(job: JobContext, name: str) -> Callable[[float], None]:
    _, low, high = next(stage for stage in _STAGES if stage[0] == name)
    job.progress(low, name)

    def report(value: float) -> None:
        job.progress(low + (high - low) * value, name)

    return report


def checked_plan(params: dict[str, Any]) -> Plan:
    """The plan of ``params["edit"]`` at its canvas (or ``params["canvas"]``), or the reason not."""
    edit = params["edit"]
    issues = validate_edit_document(edit)
    if issues:
        raise RpcError(INVALID_PARAMS, f"the edit is not valid: {issues[0].explanation}")
    canvas = params.get("canvas") or edit["canvas"]
    width, height = int(canvas["width"]), int(canvas["height"])
    if width % 2 or height % 2:
        raise RpcError(INVALID_PARAMS, "invalid params at canvas: width and height must be even")
    plan = plan_segments(edit, width, height)
    if not os.path.isabs(params["projectDir"]):
        raise RpcError(INVALID_PARAMS, "invalid params at projectDir: must be absolute")
    return plan


def probe_sources(plan: Plan, edit: dict[str, Any], project_dir: str, job: JobContext, caps: Capabilities) -> None:
    """Fills ``plan.sources`` for the media the plan's segments draw."""
    media = {entry["id"]: entry for entry in edit["media"]}
    for media_id in {segment.media for segment in plan.segments if segment.media is not None}:
        plan.sources[media_id] = _probe_source(_media_path(media[media_id], project_dir), job)
    if any(source.hdr for source in plan.sources.values()):
        _require(caps.zscale, "zscale", "to convert HDR video to standard range")


def video_input_args(plan: Plan, inputs: list[Input]) -> list[str]:
    args: list[str] = []
    for entry in inputs:
        if entry.origin is not None:
            args.append("-copyts")
            if entry.seek_from > 0:
                args += ["-ss", _seconds(entry.seek_from), "-noaccurate_seek"]
        elif entry.seek_seconds is None:
            args += ["-t", _seconds(entry.read_seconds)]
        elif entry.seek_seconds:
            # No ``-t``: with a seek FFmpeg 7.1 then writes no frame; ``-frames:v`` ends the run.
            # ``-noaccurate_seek`` keeps the frames before the seek point, one of which ``fps``
            # may need for the first frame of its grid.
            args += ["-ss", str(entry.seek_seconds), "-noaccurate_seek"]
        args += ["-i", plan.sources[entry.media].path]
    return args


def write_captions(workdir: str, chunks: list[captions_ass.Chunk], plan: Plan, edit: dict[str, Any]) -> str | None:
    """The ASS file and its fonts in ``workdir``, as the ``subtitles`` filter reads them; none with
    no captions."""
    if not chunks:
        return None
    captions_ass.write_ass(
        os.path.join(workdir, "captions.ass"), chunks, plan.rate, plan.width, plan.height, caption_style(edit), caption_custom(edit)
    )
    captions_ass.link_fonts(Path(workdir) / "fonts")
    return "captions.ass"


def script_flag(caps: Capabilities) -> str:
    return "-/filter_complex" if caps.major >= 7 else "-filter_complex_script"


def _render(params: dict[str, Any], job: JobContext) -> dict[str, Any]:
    edit = params["edit"]
    plan = checked_plan(params)
    width, height = plan.width, plan.height
    output = params["outputPath"]
    project_dir = params["projectDir"]
    partial = _check_output(output, plan)

    chunks = export_chunks(edit, plan, params) if params.get("captions", True) else []
    caps = capabilities(job)
    _require(caps.videotoolbox, "h264_videotoolbox", "to encode the video with the Mac's hardware")
    if chunks:
        _require(caps.libass, "libass", "to burn in captions")

    media = {entry["id"]: entry for entry in edit["media"]}
    probe_sources(plan, edit, project_dir, job, caps)
    inputs, assignment = assign_inputs(plan)
    input_args = video_input_args(plan, inputs)
    for item in plan.audio:
        input_args += ["-t", _seconds(mix.read_seconds(item, plan.rate)), "-i", _media_path(media[item.media], project_dir)]
    total_seconds = Fraction(plan.total_frames) / plan.rate
    script = script_flag(caps)

    # Claimed with O_EXCL: a second job given the same name is refused here, never shares the file.
    try:
        os.close(os.open(partial, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644))
    except FileExistsError:
        raise RpcError(OUTPUT_ERROR, "an export with this name is already being written") from None
    except OSError:
        raise RpcError(OUTPUT_ERROR, "the export file cannot be created") from None
    job.track_output(partial)

    workdir = tempfile.mkdtemp(prefix="s7export-")
    try:
        # 1. Measure the mix.
        with open(os.path.join(workdir, "measure.txt"), "w", encoding="utf-8") as file:
            file.write(build_graph(plan, inputs, assignment, video=False, ass_file=None))
            file.write(";\n[amix]ebur128=peak=true:framelog=quiet[ameasured]")
        run = _ffmpeg(
            [*input_args, script, "measure.txt", "-map", "[ameasured]", "-f", "null", "-"],
            job,
            workdir,
            total_seconds,
            _stage(job, "measure"),
        )
        if run.returncode != 0:
            raise _failed(run, "read the edit's audio")
        gain = fixed_gain(parse_ebur128(run.stderr_tail)[0])

        # 2. Render.
        ass_file = write_captions(workdir, chunks, plan, edit)
        with open(os.path.join(workdir, "render.txt"), "w", encoding="utf-8") as file:
            file.write(build_graph(plan, inputs, assignment, video=True, ass_file=ass_file))
            file.write(f";\n[amix]{loudness_chain(gain)}[aout]")
        bitrate = _bitrate(plan)
        run = _ffmpeg(
            [
                *input_args,
                script,
                "render.txt",
                "-map",
                "[vout]",
                "-map",
                "[aout]",
                "-r",
                _rate(plan.rate),
                "-fps_mode",
                "cfr",
                "-c:v",
                "h264_videotoolbox",
                "-profile:v",
                "high",
                "-allow_sw",
                "0",
                "-b:v",
                str(bitrate),
                "-maxrate",
                str(bitrate * 3 // 2),
                "-bufsize",
                str(bitrate * 2),
                "-colorspace",
                "bt709",
                "-color_primaries",
                "bt709",
                "-color_trc",
                "bt709",
                "-color_range",
                "tv",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ar",
                str(SAMPLE_RATE),
                "-ac",
                "2",
                "-map_metadata",
                "-1",
                "-map_chapters",
                "-1",
                "-movflags",
                "+faststart",
                "-f",
                "mp4",
                "-y",
                partial,
            ],
            job,
            workdir,
            total_seconds,
            _stage(job, "render"),
        )
        if run.returncode != 0:
            raise _failed(run, "render the export")

        # 3. Check what was written.
        run = _ffmpeg(
            ["-i", partial, "-map", "0:a:0", "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"],
            job,
            workdir,
            total_seconds,
            _stage(job, "check"),
        )
        if run.returncode != 0:
            raise _failed(run, "read back the export")
        lufs, true_peak = parse_ebur128(run.stderr_tail)
        job.raise_if_cancelled()
        os.replace(partial, output)
        job.keep_output(partial)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    return {
        "path": output,
        "durationFrames": plan.total_frames,
        "fps": timebase.rational(plan.rate),
        "width": width,
        "height": height,
        "captions": len(chunks),
        "measuredLufs": gain.measured_lufs if math.isfinite(gain.measured_lufs) else None,
        "gainDb": gain.gain_db,
        "lufs": lufs if math.isfinite(lufs) else None,
        "truePeak": true_peak if math.isfinite(true_peak) else None,
    }


#: The clips' cached transcripts (S7V-046), used only when the edit has no caption items.
TRANSCRIPTS_SCHEMA: dict[str, Any] = {
    "type": "array",
    "maxItems": 256,
    "items": {
        "type": "object",
        "additionalProperties": False,
        "required": ["media", "fps", "words"],
        "properties": {
            "media": {"type": "string"},
            "fps": {
                "type": "object",
                "additionalProperties": False,
                "required": ["num", "den"],
                "properties": {
                    "num": {"type": "integer", "minimum": 1},
                    "den": {"type": "integer", "minimum": 1},
                },
            },
            "words": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["text", "startFrame", "endFrame"],
                    "properties": {
                        "text": {"type": "string"},
                        "startFrame": {"type": "integer", "minimum": 0},
                        "endFrame": {"type": "integer", "minimum": 0},
                    },
                },
            },
        },
    },
}

METHOD = Method(
    "export.render",
    _render,
    {
        "type": "object",
        "additionalProperties": False,
        "required": ["jobId", "edit", "projectDir", "outputPath"],
        "properties": {
            "jobId": {"type": "string"},
            "edit": {"type": "object"},
            "projectDir": PATH_SCHEMA,
            "outputPath": PATH_SCHEMA,
            "captions": {"type": "boolean"},
            "transcripts": TRANSCRIPTS_SCHEMA,
            "canvas": {
                "type": "object",
                "additionalProperties": False,
                "required": ["width", "height"],
                "properties": {
                    "width": {"type": "integer", "minimum": 16, "maximum": 7680},
                    "height": {"type": "integer", "minimum": 16, "maximum": 7680},
                },
            },
        },
    },
    job=True,
)
