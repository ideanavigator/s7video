# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""Golden ``edit-frame-parity`` (S7V-082): ``edit.frame``'s picture is the export's frame.

**Real footage.** ``talking-head-01`` cut to 21 ranges at 24000/1001 (the S7V-075 caption edit),
with a 12-frame gap, a still zoom and a ramped zoom, at 9:16, 1:1 and 16:9; captioned by its
caption track (9:16 and 1:1) or by its transcript (16:9). Sampled frames: the first and last, each
side of a cut, in the gap, a caption's first frame and the frame before it, a zoomed frame, three
frames of the ramp, and late in the last range.

- (a) Each still is **bit for bit** the frame of the export's own filter graph, run over the whole
  edit from each source's start and never encoded (``reference_stills``), and it is not the frame
  before or after.
- (b) Loosely, each still scores SSIM ≥ 0.95 against the same frame of the H.264 MP4 that
  ``export.render`` writes. The lossless frame's own score is the same number, the two being equal.
- The 960 px default is the same frame through the same downscale, and one frame takes under a
  second at 1080×1920 (the median is printed; the sprint's target on the dev Mac is 0.5 s).

**Odd frame rate.** A synthetic 23.976 fps clip whose picture starts 0.542 s into the file, in a
30 fps edit with a cut back in the source: **every** frame is bit for bit the export graph's,
through the place where a source frame falls exactly between two frames of the edit (source frame
400, S7V-082's seek check), and sampled frames match the H.264 export loosely.

**MPEG-TS and MPEG-PS.** Synthetic MPEG-2 clips with MP2 sound that starts 0.31 s before the
picture, at 25 fps in a 30 fps edit with a cut back in the source. FFmpeg times these files from
the earliest stream it reads and re-bases them after a plain seek, so ``edit.frame`` seeks them on
their own timestamps with the export's origin (below): **every** frame is bit for bit the export
graph's, and sampled frames match the H.264 export loosely.

**Long camcorder clips (S7V-117).** ``edit.frame`` seeks MPEG-TS and MPEG-PS files on their own
timestamps (``-copyts``) and subtracts the export's time origin. Synthetic MPEG-TS clips with a
keyframe every 6.25 s, with 33-bit timestamps that wrap before the frame, and with a 60 s jump in
their timestamps (read from the start, as the export reads it): **every** frame bit for bit the
export graph's; a small step back in the sound keeps the seek; H.264 and MPEG-2 captures cut
mid-GOP, two recordings joined whose second clock steps back (just after the frames, or 2 minutes
after them), and H.264 intra-refresh recordings (whole, and cut at a recovery point) are read from
the start; interlaced MPEG-2 and H.264 are seeked (no H.264 comparison: the MPEG-2 sources are too
soft for its 0.95). Opt-in, ``S7VIDEO_GOLDEN_LONG=1``: a 20-minute 1080p H.264 MPEG-TS at 23.976 fps with its
sound 0.71 s before the picture (made once by the developer's FFmpeg into the test-media cache,
1.3 GB), sampled 19:50 in, heard and muted, bit for bit, every picture under 5 s, the first one
with the packet scan.

**HDR.** A synthetic HLG clip: the still is the export graph's tone-mapped frame.

No stored reference: both sides are drawn by the FFmpeg under test, the developer's or the
bundled helper. Run with ``pnpm test:golden -- edit-frame-parity``.
"""

from __future__ import annotations

import json
import os
import re
import statistics
import subprocess
import time
from fractions import Fraction
from pathlib import Path
from typing import Any

import harness
import pytest
from caption_track_export_golden import track_items
from export_support import keep_ranges, make_edit, reference_stills, still_pixels

from s7engine.jobs import JobContext
from s7engine.methods import edit_frame, export

TRANSCRIPT = harness.REPO_ROOT / "fixtures" / "media" / "talking-head-01.transcript.json"
RATE = Fraction(24000, 1001)
SOURCE_FRAMES = 3356
SEGMENTS, TOTAL = 21, 1438
GAP_BEFORE, GAP_FRAMES = 10, 12
STILL_ZOOM = (3, {"scale": 1.5, "anchorX": 0.45, "anchorY": 0.3, "rampFrames": 0})
RAMP_ZOOM = (6, {"scale": 2.0, "anchorX": 0.5, "anchorY": 0.35, "rampFrames": 6})
CANVASES = [(1080, 1920, "track"), (1080, 1080, "track"), (1920, 1080, "transcript")]
LOOSE_SSIM = 0.95
MAX_SECONDS = 1.0
#: S7V-117 AC-1: a picture 20 minutes into a long 1080p MPEG-TS clip.
LONG = os.environ.get("S7VIDEO_GOLDEN_LONG") == "1"
LONG_RECIPE = 1
LONG_MAX_SECONDS = 5.0


@pytest.fixture(autouse=True)
def engine_tools(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    disk = os.statvfs(tmp_path)
    assert disk.f_bavail * disk.f_frsize > 5 * 2**30, "under 5 GB free; not rendering"
    monkeypatch.setenv("S7_FFMPEG", harness._tool("ffmpeg"))
    monkeypatch.setenv("S7_FFPROBE", harness._tool("ffprobe"))


def _still(edit: dict[str, Any], frame: int, out: Path, **params: Any) -> tuple[Path, float]:
    """``edit.frame``'s PNG and the seconds it took."""
    target = out / f"still-{frame}-{params.get('maxSide', 0)}.png"
    started = time.perf_counter()
    edit_frame._frame(
        {"edit": edit, "projectDir": str(out), "timelineFrame": frame, "outputPath": str(target), **params}, JobContext.detached()
    )
    return target, time.perf_counter() - started


def _exported_frames(edit: dict[str, Any], frames: list[int], out: Path, **params: Any) -> dict[int, Path]:
    """The given frames of the H.264 MP4 ``export.render`` writes for the edit, as PNGs."""
    video = out / "export.mp4"
    export._render({"edit": edit, "projectDir": str(out), "outputPath": str(video), **params}, JobContext.detached())
    wanted = sorted(set(frames))
    select = "+".join(f"eq(n\\,{frame})" for frame in wanted)
    subprocess.run(
        [harness._tool("ffmpeg"), "-v", "error", "-y", "-i", str(video), "-vf", f"select={select},format=rgb24", "-fps_mode",
         "passthrough", "-frames:v", str(len(wanted)), str(out / "export-%04d.png")],
        check=True,
    )
    return {frame: out / f"export-{index + 1:04d}.png" for index, frame in enumerate(wanted)}


def _ssim(a: Path, b: Path) -> float:
    run = subprocess.run(
        [harness._tool("ffmpeg"), "-hide_banner", "-i", str(a), "-i", str(b), "-filter_complex", "[0][1]ssim", "-f", "null", "-"],
        capture_output=True, text=True, check=True,
    )
    found = re.findall(r"All:([0-9.]+|inf)", run.stderr)[-1]
    return 1.0 if found == "inf" else float(found)


def _assert_loose(stills: dict[int, Path], exported: dict[int, Path]) -> dict[int, float]:
    scores = {frame: _ssim(stills[frame], exported[frame]) for frame in stills}
    assert min(scores.values()) >= LOOSE_SSIM, scores
    return scores


def _say(capsys: pytest.CaptureFixture[str], what: str, scores: dict[int, float]) -> None:
    """The measured numbers, shown on a passing run too: the PR records them."""
    with capsys.disabled():
        print(f"\nedit-frame-parity {what}; SSIM against H.264 {min(scores.values()):.4f} to {max(scores.values()):.4f}")


def _talking_head_edit(source: Path, width: int, height: int, captions_from: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """The edit and the extra ``export.render`` params (the transcript, when it gives the captions)."""
    stored = json.loads(TRANSCRIPT.read_text(encoding="utf-8"))
    transcript = {
        "media": "cam",
        "fps": stored["fps"],
        "words": [{key: word[key] for key in ("text", "startFrame", "endFrame")} for word in stored["words"]],
    }
    ranges = keep_ranges(SOURCE_FRAMES, SEGMENTS, TOTAL)
    plain = make_edit(source=source, ranges=ranges, fps=RATE, duration_frames=SOURCE_FRAMES, width=width, height=height)
    items = track_items(export.plan_segments(plain, width, height), transcript) if captions_from == "track" else None
    edit = make_edit(source=source, ranges=ranges, fps=RATE, duration_frames=SOURCE_FRAMES, width=width, height=height, captions=items)
    video = edit["tracks"][0]["items"]
    # The gap moves the video only, so the captions that were over the next range play over black.
    for item in video[GAP_BEFORE:]:
        item["start"] += GAP_FRAMES
    for index, value in (STILL_ZOOM, RAMP_ZOOM):
        video[index]["zoom"] = value
    return edit, ({} if captions_from == "track" else {"transcripts": [transcript]})


@pytest.mark.parametrize(("width", "height", "captions_from"), CANVASES, ids=["9x16", "1x1", "16x9"])
def test_stills_are_the_exports_frames(media, tmp_path: Path, capsys: pytest.CaptureFixture[str], width: int, height: int, captions_from: str) -> None:
    edit, extra = _talking_head_edit(media("talking-head-01"), width, height, captions_from)
    plan = export.plan_segments(edit, width, height)
    assert plan.total_frames == TOTAL + GAP_FRAMES
    video = edit["tracks"][0]["items"]
    chunks = export.export_chunks(edit, plan, extra)
    assert len(chunks) > 40
    gap_start = video[GAP_BEFORE]["start"] - GAP_FRAMES
    caption = next(chunk for chunk in chunks if chunk.start > video[1]["start"] and chunks[chunks.index(chunk) - 1].end < chunk.start)
    ramp_start = video[RAMP_ZOOM[0]]["start"]
    samples = {
        "first": 0,
        "before a cut": video[1]["start"] - 1,
        "after a cut": video[1]["start"],
        "before the gap": gap_start - 1,
        "in the gap": gap_start + GAP_FRAMES // 2,
        "before a caption": caption.start - 1,
        "a caption's first frame": caption.start,
        "still zoom": video[STILL_ZOOM[0]]["start"] + 10,
        "ramp start": ramp_start,
        "ramp": ramp_start + 3,
        "ramp end": ramp_start + RAMP_ZOOM[1]["rampFrames"],
        "late": video[-1]["start"] + video[-1]["duration"] // 2,
        "last": plan.total_frames - 1,
    }
    frames = sorted(set(samples.values()))
    assert len(frames) == len(samples)
    around = sorted({near for frame in frames for near in (frame - 1, frame, frame + 1) if 0 <= near < plan.total_frames})
    reference = reference_stills(edit, around, tmp_path, **extra)

    stills: dict[int, Path] = {}
    seconds: list[float] = []
    for frame in frames:
        stills[frame], took = _still(edit, frame, tmp_path, maxSide=edit_frame.MAX_SIDE, **extra)
        seconds.append(took)
    pixels = {frame: still_pixels(path) for frame, path in stills.items()}
    # (a) Bit for bit the export graph's frame, and not a neighbour's (the gap's black aside).
    assert [name for name, frame in samples.items() if pixels[frame] != reference[frame]] == []
    moving = [frame for name, frame in samples.items() if name not in ("before the gap", "in the gap")]
    assert all(pixels[frame] != reference[near] for frame in moving for near in (frame - 1, frame + 1) if near in reference)
    # The gap is black, with the caption that plays over it when the track still has one there.
    gap = pixels[samples["in the gap"]]
    captioned = any(chunk.start <= samples["in the gap"] < chunk.end for chunk in chunks)
    assert (set(gap) != {0}) == captioned
    # The caption appears on its first frame: the frame before has none of its pixels' change.
    assert pixels[samples["a caption's first frame"]] != pixels[samples["before a caption"]]

    # (b) Loosely the H.264 export's frame.
    scores = _assert_loose(stills, _exported_frames(edit, frames, tmp_path, **extra))

    # The default size is the same frame, scaled down last.
    small, _ = _still(edit, samples["a caption's first frame"], tmp_path, **extra)
    wanted = reference_stills(edit, [samples["a caption's first frame"]], tmp_path, max_side=edit_frame.DEFAULT_MAX_SIDE, **extra)
    assert still_pixels(small) == wanted[samples["a caption's first frame"]]
    assert max(edit_frame._png_size(str(small))) == edit_frame.DEFAULT_MAX_SIDE

    median = statistics.median(seconds)
    _say(capsys, f"{width}x{height}: {len(frames)} frames bit-exact; median {median:.3f} s, max {max(seconds):.3f} s per frame", scores)
    assert median < MAX_SECONDS, seconds


def _synthetic(path: Path, video: str, extra: list[str], *, offset: str | None = None, seconds: int) -> Path:
    """``testsrc2`` at half size, scaled up: every frame differs, and it is soft enough for H.264."""
    subprocess.run(
        [harness._tool("ffmpeg"), "-v", "error", "-y", *(["-itsoffset", offset] if offset else []), "-f", "lavfi", "-i", video,
         "-f", "lavfi", "-i", f"sine=r=48000:d={seconds}", *extra, str(path)],
        check=True,
    )
    return path


def test_every_frame_of_23_976_media_in_a_30_fps_edit(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    width, height = 540, 960
    source = _synthetic(
        tmp_path / "film.mp4", f"testsrc2=s={width // 2}x{height // 2}:r=24000/1001:d=45,scale={width}:{height}",
        ["-c:v", "mpeg4", "-q:v", "4", "-g", "48", "-c:a", "aac"], offset="0.542", seconds=45,
    )
    # Source frame 400 is at 500.5 edit frames: the second range crosses it, the third goes back.
    ranges = [(5, 125), (440, 560), (100, 160), (1200, 1260)]
    edit = make_edit(source=source, ranges=ranges, fps=Fraction(30), duration_frames=1350, width=width, height=height)
    total = sum(end - start for start, end in ranges)
    reference = reference_stills(edit, list(range(total)), tmp_path)
    stills = {frame: _still(edit, frame, tmp_path, maxSide=edit_frame.MAX_SIDE)[0] for frame in range(total)}
    wrong = [frame for frame, path in stills.items() if still_pixels(path) != reference[frame]]
    assert wrong == []
    # 23.976 in 30 repeats every fifth frame; the rest of the time the neighbours differ.
    assert sum(reference[frame] != reference[frame + 1] for frame in range(total - 1)) > total * 3 // 4
    sampled = [0, 119, 120, 179, 180, 181, 239, 240, total - 1]
    scores = _assert_loose({frame: stills[frame] for frame in sampled}, _exported_frames(edit, sampled, tmp_path))
    _say(capsys, f"23.976 in 30: {total} frames bit-exact", scores)


@pytest.mark.parametrize("name", ["camera.ts", "camera.mpg"])
def test_every_frame_of_mpeg_ts_and_ps_media(tmp_path: Path, capsys: pytest.CaptureFixture[str], name: str) -> None:
    width, height = 540, 960
    source = _synthetic(
        tmp_path / name, f"testsrc2=s={width // 2}x{height // 2}:r=25:d=12,scale={width}:{height}",
        ["-c:v", "mpeg2video", "-q:v", "4", "-g", "15", "-bf", "2", "-c:a", "mp2"], offset="0.31", seconds=12,
    )
    assert not export._probe_source(str(source), JobContext.detached()).steady_origin
    # Past the first seconds, where a seek went wrong, then back in the source.
    ranges = [(150, 210), (6, 36), (300, 330)]
    edit = make_edit(source=source, ranges=ranges, fps=Fraction(30), duration_frames=360, width=width, height=height)
    total = sum(end - start for start, end in ranges)
    reference = reference_stills(edit, list(range(total)), tmp_path)
    stills = {frame: _still(edit, frame, tmp_path, maxSide=edit_frame.MAX_SIDE)[0] for frame in range(total)}
    assert [frame for frame, path in stills.items() if still_pixels(path) != reference[frame]] == []
    # 25 in 30 repeats every sixth frame.
    assert sum(reference[frame] != reference[frame + 1] for frame in range(total - 1)) > total * 3 // 4
    sampled = [0, 59, 60, 89, 90, total - 1]
    scores = _assert_loose({frame: stills[frame] for frame in sampled}, _exported_frames(edit, sampled, tmp_path))
    _say(capsys, f"{name}, 25 in 30: {total} frames bit-exact", scores)


def test_hdr_source_is_tone_mapped_as_the_export_does(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    if not export.capabilities(JobContext.detached()).zscale:
        pytest.skip("this ffmpeg has no zscale; the export refuses HDR sources too")
    width, height = 1080, 1920
    source = _synthetic(
        tmp_path / "hlg.mkv", f"testsrc2=s={width // 2}x{height // 2}:r=30:d=3,scale={width}:{height}",
        ["-pix_fmt", "yuv420p10le", "-c:v", "ffv1", "-color_primaries", "bt2020", "-color_trc", "arib-std-b67",
         "-colorspace", "bt2020nc", "-color_range", "tv", "-c:a", "pcm_s16le"], seconds=3,
    )
    edit = make_edit(source=source, ranges=[(5, 35), (50, 80)], fps=Fraction(30), duration_frames=90, width=width, height=height)
    frames = [0, 29, 30, 59]
    reference = reference_stills(edit, frames, tmp_path)
    stills = {frame: _still(edit, frame, tmp_path, maxSide=edit_frame.MAX_SIDE)[0] for frame in frames}
    assert [frame for frame in frames if still_pixels(stills[frame]) != reference[frame]] == []
    scores = _assert_loose(stills, _exported_frames(edit, frames, tmp_path))
    _say(capsys, f"HDR: {len(frames)} frames bit-exact", scores)


def _joined(path: Path, width: int, height: int) -> Path:
    """Two recordings in one MPEG-TS file, the second 60 s later on the file's clock."""
    parts = [
        _synthetic(path.with_name(f"part-{index}.ts"), f"testsrc2=s={width // 2}x{height // 2}:r=25:d=6,scale={width}:{height}",
                   ["-c:v", "mpeg2video", "-q:v", "4", "-g", "15", "-bf", "2", "-c:a", "mp2", *extra], offset="0.31", seconds=6)
        for index, extra in enumerate([[], ["-output_ts_offset", "60"]])
    ]
    path.write_bytes(b"".join(part.read_bytes() for part in parts))
    return path


def _x264() -> str | None:
    """An FFmpeg with libx264 to make an H.264 clip: the one under test or the developer's."""
    for tool in (harness._tool("ffmpeg"), "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"):
        if Path(tool).exists() and b"libx264" in subprocess.run([tool, "-hide_banner", "-encoders"], capture_output=True).stdout:
            return tool
    return None


def _cut(source: Path, out: Path, share: float) -> Path:
    """A capture that starts mid-GOP: the bytes from ``share`` of the way in, on a 188-byte packet."""
    data = source.read_bytes()
    out.write_bytes(data[int(len(data) * share) // 188 * 188 :])
    return out


def _stepped_back(path: Path, width: int, height: int) -> Path:
    """Two recordings joined, the second's sound starting 26 ms before the first's ends."""
    parts = [
        _synthetic(path.with_name(f"step-{index}.ts"), f"testsrc2=s={width // 2}x{height // 2}:r=25:d=6,scale={width}:{height}",
                   ["-c:v", "mpeg2video", "-q:v", "4", "-g", "15", "-bf", "2", "-c:a", "mp2", *extra], offset=offset, seconds=6)
        for index, (offset, extra) in enumerate([("0.71", []), ("0.76", ["-output_ts_offset", "5.95"])])
    ]
    path.write_bytes(b"".join(part.read_bytes() for part in parts))
    return path


def _restarted(path: Path, width: int, height: int, seconds: tuple[int, int], start: str | None) -> Path:
    """Two recordings joined, the second (its pictures negated) with its clock at ``start``: back
    to before the first's end."""
    parts = [
        _synthetic(path.with_name(f"rec-{index}.ts"), f"testsrc2=s={width // 2}x{height // 2}:r=25:d={length},scale={width}:{height}",
                   ["-c:v", "mpeg2video", "-q:v", "4", "-g", "15", "-bf", "2", "-c:a", "mp2", *extra], offset="0.71", seconds=length)
        for index, (length, extra) in enumerate(
            [(seconds[0], []), (seconds[1], ["-vf", "negate", *(["-output_ts_offset", start] if start else [])])]
        )
    ]
    path.write_bytes(b"".join(part.read_bytes() for part in parts))
    return path


INTRA_REFRESH = ["-c:v", "libx264", "-preset", "veryfast", "-x264-params", "intra-refresh=1:keyint=48", "-bf", "0", "-c:a", "aac"]
INTERLACED = {
    "interlaced-mpeg2": ["-c:v", "mpeg2video", "-q:v", "4", "-g", "15", "-bf", "2", "-flags", "+ildct+ilme", "-vf", "setfield=tff", "-c:a", "mp2"],
    "interlaced-h264": ["-c:v", "libx264", "-preset", "veryfast", "-g", "24", "-bf", "2", "-flags", "+ildct+ilme", "-x264-params", "tff=1", "-c:a", "aac"],
}


@pytest.mark.parametrize(
    "case",
    ["keyframe-gap", "wrap", "jump", "step-back", "mid-gop-mpeg2", "mid-gop-h264", "restart-near", "restart-far", "intra-refresh",
     "intra-refresh-cut", "interlaced-mpeg2", "interlaced-h264"],
)
def test_every_frame_of_awkward_transport_streams(tmp_path: Path, capsys: pytest.CaptureFixture[str], case: str) -> None:
    width, height = 540, 960
    video = f"testsrc2=s={width // 2}x{height // 2}:r=25:d=20,scale={width}:{height}"
    mpeg2 = ["-c:v", "mpeg2video", "-q:v", "4", "-bf", "2", "-c:a", "mp2"]
    if case == "jump":
        source, ranges = _joined(tmp_path / "joined.ts", width, height), [(150, 170), (200, 240)]
    elif case == "step-back":
        # FFmpeg mends only steps back over 0.1 s: the seek is kept and must agree.
        source, ranges = _stepped_back(tmp_path / "stepped.ts", width, height), [(150, 170), (200, 240)]
    elif case.startswith("restart"):
        # The second recording's clock steps back past the frames: just after them (6.5 s back),
        # or restarting 2 minutes after them. Read from the start.
        if case.endswith("near"):
            source, ranges = _restarted(tmp_path / "restart.ts", width, height, (10, 10), "3.5"), [(255, 275), (280, 295)]
        else:
            source, ranges = _restarted(tmp_path / "restart.ts", width, height, (175, 60), None), [(1500, 1510), (1600, 1610)]
    elif case.startswith(("intra-refresh", "interlaced")):
        # H.264 intra refresh: every keyframe after the first is a recovery point, and a capture
        # cut at one decodes its first picture 0.75 s later. Interlaced: HDV and AVCHD pictures.
        tool = harness._tool("ffmpeg") if case == "interlaced-mpeg2" else _x264()
        if tool is None:
            pytest.skip("no ffmpeg here can make an H.264 clip")
        whole = tmp_path / "whole.ts"
        subprocess.run(
            [tool, "-v", "error", "-y", "-itsoffset", "0.71", "-f", "lavfi", "-i", video, "-f", "lavfi", "-i", "sine=r=48000:d=20",
             *INTERLACED.get(case, INTRA_REFRESH), str(whole)],
            check=True,
        )
        source, ranges = whole, [(300, 330), (420, 440)]
        if case == "intra-refresh-cut":
            source = tmp_path / "capture.ts"
            subprocess.run([tool, "-v", "error", "-y", "-ss", "8", "-i", str(whole), "-map", "0", "-c", "copy", str(source)], check=True)
            ranges = [(120, 150), (200, 220)]
    elif case.startswith("mid-gop"):
        # The export counts from the first decoded frame: read from the start.
        codecs = ["-c:v", "libx264", "-preset", "veryfast", "-g", "48", "-bf", "2", "-c:a", "aac"] if case.endswith("h264") else [*mpeg2, "-g", "15"]
        tool = _x264() if case.endswith("h264") else harness._tool("ffmpeg")
        if tool is None:
            pytest.skip("no ffmpeg here can make an H.264 clip")
        whole = tmp_path / "whole.ts"
        subprocess.run(
            [tool, "-v", "error", "-y", "-itsoffset", "0.71", "-f", "lavfi", "-i", video, "-f", "lavfi", "-i", "sine=r=48000:d=20",
             *codecs, str(whole)],
            check=True,
        )
        source, ranges = _cut(whole, tmp_path / "capture.ts", 0.33), [(120, 160), (200, 220)]
    elif case == "wrap":
        # The 33-bit timestamps wrap about 10.7 s in.
        source = _synthetic(tmp_path / "wrap.ts", video, [*mpeg2, "-g", "15", "-output_ts_offset", "95433"], offset="0.31", seconds=20)
        ranges = [(300, 340), (360, 380)]
    else:
        # A keyframe every 6 s: a one-second head start alone lands on the next one.
        source = _synthetic(tmp_path / "gop.ts", video, [*mpeg2, "-g", "150", "-sc_threshold", "1000000000"], offset="0.31", seconds=20)
        ranges = [(300, 340), (420, 440)]
    edit = make_edit(source=source, ranges=ranges, fps=Fraction(30), duration_frames=10_000, width=width, height=height)
    total = sum(end - start for start, end in ranges)
    reference = reference_stills(edit, list(range(total)), tmp_path)
    stills = {frame: _still(edit, frame, tmp_path, maxSide=edit_frame.MAX_SIDE)[0] for frame in range(total)}
    assert [frame for frame, path in stills.items() if still_pixels(path) != reference[frame]] == []
    with capsys.disabled():
        print(f"\nedit-frame-parity MPEG-TS {case}, 25 in 30: {total} frames bit-exact")


def _long_camcorder() -> Path:
    """The 20-minute clip, made once into the test-media cache (never the repo)."""
    path = harness.media_dir() / "synth" / f"long-camcorder-v{LONG_RECIPE}.ts"
    if path.is_file():
        return path
    ffmpeg = harness._tool("ffmpeg")
    if b"libx264" not in subprocess.run([ffmpeg, "-hide_banner", "-encoders"], capture_output=True, check=True).stdout:
        pytest.skip("making the long clip needs an FFmpeg with libx264 (the developer's)")
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f"{path.stem}.part.ts")
    subprocess.run(
        [ffmpeg, "-v", "error", "-y", "-itsoffset", "0.71", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=24000/1001:d=1200",
         "-f", "lavfi", "-i", "sine=r=48000:d=1201", "-c:v", "libx264", "-preset", "veryfast", "-b:v", "8M", "-g", "12", "-bf", "2",
         "-c:a", "aac", "-b:a", "128k", str(partial)],
        check=True,
    )
    os.replace(partial, path)
    return path


@pytest.mark.skipif(not LONG, reason="opt-in (S7VIDEO_GOLDEN_LONG=1): makes and caches a 20-minute 1080p clip, 1.3 GB")
@pytest.mark.parametrize("muted", [False, True], ids=["heard", "muted"])
def test_a_picture_20_minutes_into_a_camcorder_clip(tmp_path: Path, capsys: pytest.CaptureFixture[str], muted: bool) -> None:
    source = _long_camcorder()
    width, height = 1920, 1080
    # 19:50 into the clip, in a 30 fps edit.
    edit = make_edit(source=source, ranges=[(35_700, 35_760)], fps=Fraction(30), duration_frames=36_000, width=width, height=height)
    for item in edit["tracks"][0]["items"]:
        item["muted"] = muted
    frames = list(range(0, 60, 5))
    reference = reference_stills(edit, frames, tmp_path)
    # The first picture scans the file; the next ones reuse the scan.
    edit_frame._SCANS.clear()
    seconds: list[float] = []
    for frame in frames:
        still, took = _still(edit, frame, tmp_path, maxSide=edit_frame.MAX_SIDE)
        assert still_pixels(still) == reference[frame], frame
        seconds.append(took)
    median = statistics.median(seconds)
    with capsys.disabled():
        print(f"\nedit-frame-parity long camcorder ({'muted' if muted else 'heard'}): {len(frames)} frames 19:50 in bit-exact; "
              f"first picture {seconds[0]:.2f} s (with the scan), then median {statistics.median(seconds[1:]):.2f} s")
    assert max(seconds) < LONG_MAX_SECONDS and median < LONG_MAX_SECONDS, seconds
