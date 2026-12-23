# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""Builders for export tests: an ``edit.json`` from keep ranges, and the probe numbers it needs.

Keep ranges are half-open source frames ``(in, out)`` at the edit's rate, played in order.
"""

from __future__ import annotations

import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path
from typing import Any

from engine_support import FFMPEG, FFPROBE

from s7engine import captions_from_words, mix
from s7engine.ffmpeg import tool_path
from s7engine.jobs import JobContext
from s7engine.methods import edit_frame, export


def keep_ranges(source_frames: int, count: int, total: int, margin: int = 5) -> list[tuple[int, int]]:
    """``count`` ranges of near-equal length adding up to ``total`` frames, evenly spaced."""
    lengths = [total // count + (1 if index < total % count else 0) for index in range(count)]
    gap = (source_frames - 2 * margin - total) // count
    ranges, at = [], margin
    for length in lengths:
        ranges.append((at, at + length))
        at += length + gap
    return ranges


def timeline_of(ranges: list[tuple[int, int]], frame: int) -> int | None:
    """Where source frame ``frame`` lands on the timeline, or None when it was cut."""
    at = 0
    for start, end in ranges:
        if start <= frame < end:
            return at + frame - start
        at += end - start
    return None


def make_edit(
    *,
    source: Path,
    ranges: list[tuple[int, int]],
    fps: Fraction,
    duration_frames: int,
    width: int = 1080,
    height: int = 1920,
    captions: list[dict[str, Any]] | None = None,
    has_audio: bool = True,
) -> dict[str, Any]:
    items, at = [], 0
    for index, (start, end) in enumerate(ranges):
        items.append({"id": f"v{index}", "media": "cam", "start": at, "duration": end - start, "in": start})
        at += end - start
    tracks: list[dict[str, Any]] = [{"kind": "video", "id": "V1", "role": "main", "items": items}]
    if captions is not None:
        tracks.append({"kind": "caption", "id": "C1", "style": "s7-neutral", "items": captions})
    return {
        "version": 1,
        "fps": {"num": fps.numerator, "den": fps.denominator},
        "canvas": {"width": width, "height": height},
        "media": [
            {
                "id": "cam",
                "kind": "video",
                "reference": str(source),
                "fingerprint": {"sha256": "0" * 64, "size": source.stat().st_size},
                "probe": {"hasVideo": True, "hasAudio": has_audio, "durationFrames": duration_frames},
            }
        ],
        "tracks": tracks,
        "markers": [],
        "metadata": {},
    }


def caption_items_from_words(words: list[dict[str, Any]], ranges: list[tuple[int, int]]) -> list[dict[str, Any]]:
    """One caption item per word kept whole by the cut, on the timeline (words.json shape in)."""
    items = []
    for index, word in enumerate(words):
        start = timeline_of(ranges, word["start"])
        last = timeline_of(ranges, word["end"] - 1)
        if start is None or last is None or last - start != word["end"] - 1 - word["start"]:
            continue
        duration = word["end"] - word["start"]
        items.append(
            {
                "id": f"c{index}",
                "start": start,
                "duration": duration,
                "text": word["text"],
                "words": [{"text": word["text"], "start": start, "duration": duration}],
            }
        )
    return items


def decode_gray(path: Path, size: str, extra: list[str] | None = None) -> bytes:
    assert FFMPEG is not None
    return subprocess.run(
        [FFMPEG, "-v", "error", "-i", str(path), *(extra or []), "-vf", f"scale={size}:flags=area,format=gray", "-f", "rawvideo", "-"],
        check=True,
        capture_output=True,
    ).stdout


def decode_audio_mono(path: Path) -> list[float]:
    import array

    assert FFMPEG is not None
    raw = subprocess.run(
        [FFMPEG, "-v", "error", "-i", str(path), "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
        check=True,
        capture_output=True,
    ).stdout
    samples = array.array("f")
    samples.frombytes(raw)
    return list(samples)


def stream_info(path: Path) -> dict[str, Any]:
    import json

    assert FFPROBE is not None
    out = subprocess.run(
        [
            FFPROBE,
            "-v",
            "error",
            "-count_frames",
            "-show_entries",
            "stream=codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,sample_rate,channels,"
            "color_space,color_transfer,color_primaries,color_range,nb_read_frames,start_time,duration",
            "-show_entries",
            "format=format_name",
            "-of",
            "json",
            str(path),
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out)


def reference_stills(
    edit: dict[str, Any],
    frames: list[int],
    project: Path,
    *,
    max_side: int = edit_frame.MAX_SIDE,
) -> dict[int, bytes]:
    """Timeline frames of the export's own picture, never encoded: the whole edit through
    ``export.render``'s filter graph, sound included (FFmpeg times an MPEG-TS file by the streams it
    reads), decoded from each source's start as the export does, with the wanted frames turned into
    ``edit.frame``'s RGB still. Raw rgb24, by frame.

    Needs ``S7_FFMPEG`` and ``S7_FFPROBE`` (the ``tools`` fixture)."""
    params: dict[str, Any] = {"edit": edit, "projectDir": str(project)}
    job = JobContext.detached()
    caps = export.capabilities(job)
    plan = export.checked_plan(params)
    export.probe_sources(plan, edit, str(project), job, caps)
    inputs, assignment = export.assign_inputs(plan)
    input_args = export.video_input_args(plan, inputs)
    media = {entry["id"]: entry for entry in edit["media"]}
    for item in plan.audio:
        input_args += ["-t", export._seconds(mix.read_seconds(item, plan.rate)), "-i", export._media_path(media[item.media], str(project))]
    wanted = sorted(set(frames))
    assert wanted and 0 <= wanted[0] and wanted[-1] < plan.total_frames, (wanted, plan.total_frames)
    width, height = edit_frame.still_size(plan.width, plan.height, max_side)
    with tempfile.TemporaryDirectory(prefix="s7reference-") as workdir:
        ass_file = export.write_captions(workdir, export.export_chunks(edit, plan), plan, edit)
        graph = export.build_graph(plan, inputs, assignment, video=True, ass_file=ass_file)
        # As runs: FFmpeg 9 refuses an expression of a few hundred terms.
        runs: list[list[int]] = []
        for frame in wanted:
            if runs and frame == runs[-1][1] + 1:
                runs[-1][1] = frame
            else:
                runs.append([frame, frame])
        select = "+".join(f"between(n\\,{first}\\,{last})" for first, last in runs)
        Path(workdir, "reference.txt").write_text(
            f"{graph};\n[vout]select={select}[vpick];\n{edit_frame.still_chain(plan, max_side, source='vpick')};\n[amix]anullsink",
            encoding="utf-8",
        )
        raw = subprocess.run(
            [
                tool_path("ffmpeg"), "-v", "error", "-nostdin", *input_args,
                export.script_flag(caps), "reference.txt", "-map", "[still]", "-fps_mode", "passthrough",
                # Without a frame limit FFmpeg 7.1 keeps decoding (and once asserted) after the last pick.
                "-frames:v", str(len(wanted)), "-f", "rawvideo", "-",
            ],
            check=True,
            capture_output=True,
            cwd=workdir,
        ).stdout
    size = width * height * 3
    assert len(raw) == size * len(wanted), (len(raw), size, len(wanted))
    return {frame: raw[index * size : (index + 1) * size] for index, frame in enumerate(wanted)}


def still_pixels(png: Path) -> bytes:
    """A PNG's pixels as raw rgb24."""
    assert FFMPEG is not None
    return subprocess.run(
        [FFMPEG, "-v", "error", "-i", str(png), "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], check=True, capture_output=True
    ).stdout


def transcript_caption_items(plan: export.Plan, transcripts: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """The caption items "add captions" writes from the clips' transcripts (S7V-075): one per uncut
    run, words in timeline frames. The app's ``captionItemsFor`` writes them; ``map_words`` is its
    reference (``captionWordsParity.test.ts``). Only such a track captions an export (S7V-179)."""
    items = []
    for index, group in enumerate(captions_from_words.map_words(plan.segments, transcripts, plan.rate)):
        start, end = group[0].start, max(word.end for word in group)
        items.append(
            {
                "id": f"c{index + 1}",
                "start": start,
                "duration": end - start,
                "text": " ".join(word.text for word in group),
                "words": [{"text": word.text, "start": word.start, "duration": word.end - word.start} for word in group],
            }
        )
    return items
