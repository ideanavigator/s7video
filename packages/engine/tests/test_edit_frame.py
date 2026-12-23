# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""`edit.frame` (S7V-082): one timeline frame, drawn by the export's own filter graph.

The reference for every picture is ``reference_stills``: the whole edit through that graph from
each source's start, sound included, as the export decodes it, never encoded. ``edit.frame`` seeks
instead, so the frames compared are the ones a seek could get wrong: after a cut, back in a source,
at another frame rate than the edit's, late in a clip, and in MPEG-TS and MPEG-PS files, where it
seeks on the file's own timestamps and falls back to the export's read from the start when that
can't be trusted (S7V-117). The golden ``edit-frame-parity`` does the same on real footage and
against the H.264 export.
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import replace
from fractions import Fraction
from pathlib import Path
from typing import Any

import pytest
from engine_support import FFMPEG, Wire, make_clip
from export_support import make_edit, reference_stills, still_pixels, transcript_caption_items

from s7engine import ffmpeg, rpc
from s7engine.jobs import JobContext
from s7engine.methods import edit_frame, export
from s7engine.zoom import Zoom

W, H = 180, 320

pytestmark = pytest.mark.usefixtures("tools")


MPEG4_AAC = ["-c:v", "mpeg4", "-q:v", "5", "-g", "24", "-c:a", "aac"]
#: For MPEG-TS and MPEG-PS files, with B-frames; both encoders are in the bundled FFmpeg too.
MPEG2_MP2 = ["-c:v", "mpeg2video", "-q:v", "5", "-g", "15", "-bf", "2", "-c:a", "mp2"]


def x264_ffmpeg() -> str | None:
    """An FFmpeg that can make H.264 clips: the one under test, or the developer's (the bundled one
    has no libx264). Only the clip is made with it."""
    for tool in (FFMPEG, "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"):
        if tool and Path(tool).exists() and b"libx264" in subprocess.run([tool, "-hide_banner", "-encoders"], capture_output=True).stdout:
            return tool
    return None


def moving_clip(
    path: Path, fps: str, seconds: float, *, offset: str | None = None, codecs: list[str] = MPEG4_AAC, tool: str | None = None
) -> Path:
    """``testsrc2`` (every frame differs) with sound; ``offset`` starts the picture that much later."""
    assert FFMPEG is not None
    video = ["-f", "lavfi", "-i", f"testsrc2=s=320x240:r={fps}:d={seconds}"]
    subprocess.run(
        [tool or FFMPEG, "-v", "error", "-y", *(["-itsoffset", offset] if offset else []), *video, "-f", "lavfi", "-i",
         f"sine=r=48000:d={seconds}", *codecs, str(path)],
        check=True,
    )
    return path


@pytest.fixture(scope="module")
def clip_30(tmp_path_factory: pytest.TempPathFactory) -> Path:
    if FFMPEG is None:
        pytest.skip("needs ffmpeg")
    return moving_clip(tmp_path_factory.mktemp("edit-frame") / "cam.mp4", "30", 8)


class ToolRuns:
    """The FFmpeg and FFprobe command lines the engine ran."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.args: list[list[str]] = []
        popen = subprocess.Popen

        def spy(args: Any, *rest: Any, **options: Any) -> Any:
            if isinstance(args, list):
                self.args.append([str(arg) for arg in args])
            return popen(args, *rest, **options)

        monkeypatch.setattr(ffmpeg.subprocess, "Popen", spy)

    @property
    def renders(self) -> list[list[str]]:
        return [args for args in self.args if "frame.txt" in args]

    @property
    def scans(self) -> list[list[str]]:
        return [args for args in self.args if "packet=stream_index,pts,dts,flags" in args]

    def clear(self) -> None:
        self.args.clear()


@pytest.fixture
def tool_runs(monkeypatch: pytest.MonkeyPatch) -> ToolRuns:
    return ToolRuns(monkeypatch)


def ts_clip(path: Path, fps: str, seconds: float, *, offset: str | None = "0.71", codecs: list[str] = MPEG2_MP2, extra: list[str] | None = None) -> Path:
    """``moving_clip`` in MPEG-TS or MPEG-PS, its sound ``offset`` seconds before the picture."""
    return moving_clip(path, fps, seconds, offset=offset, codecs=[*codecs, *(extra or [])])


def captions(*spans: tuple[int, int, str]) -> list[dict[str, Any]]:
    return [{"id": f"c{index}", "start": start, "duration": end - start, "text": text} for index, (start, end, text) in enumerate(spans)]


def render(edit: dict[str, Any], frame: int, out: Path, **params: Any) -> dict[str, Any]:
    target = out / f"f{frame}.png"
    return edit_frame._frame(
        {"edit": edit, "projectDir": str(out), "timelineFrame": frame, "outputPath": str(target), **params}, JobContext.detached()
    )


def assert_frames_match(edit: dict[str, Any], frames: list[int], out: Path, **params: Any) -> dict[int, bytes]:
    """Every frame's still is the export graph's frame, bit for bit; returns the stills' pixels."""
    wanted = reference_stills(edit, frames, out)
    stills = {frame: still_pixels(Path(render(edit, frame, out, maxSide=edit_frame.MAX_SIDE, **params)["path"])) for frame in frames}
    wrong = [frame for frame in frames if stills[frame] != wanted[frame]]
    assert not wrong, wrong
    return stills


# --- The one-frame plan (no FFmpeg) ---------------------------------------------------------------


def planned(
    tmp_path: Path,
    ranges: list[tuple[int, int]],
    rate: Fraction,
    offset: Fraction = Fraction(0),
    *,
    steady: bool = True,
    sound: bool = True,
    when_muted: bool = False,
) -> export.Plan:
    source = tmp_path / "cam.mp4"
    source.write_bytes(b"x")
    plan = export.plan_segments(make_edit(source=source, ranges=ranges, fps=rate, duration_frames=100_000), 1080, 1920)
    plan.sources["cam"] = export.Source(str(source), offset, sound, False, steady_origin=steady, sound_when_muted=when_muted)
    return plan


def test_one_frame_plan_seeks_whole_seconds_and_counts_from_the_container_start(tmp_path: Path) -> None:
    plan = planned(tmp_path, [(10, 40), (3000, 3100)], Fraction(30000, 1001), offset=Fraction(271, 500))
    # 0.542 s is 16.24 frames: `fps` puts the first frame on 16.
    assert export.first_grid(plan.sources["cam"], plan.rate) == 16
    only, inputs, assignment = edit_frame.frame_plan(plan, 35)
    # Timeline 35 is 5 frames into the second range: source frame 3005, grid frame 3021, at 100.8 s.
    assert only.segments == [export.Segment(35, 1, "cam", 3021)]
    assert (inputs, assignment) == ([export.Input("cam", Fraction(0), 99)], [0])
    assert export.video_input_args(only, inputs) == ["-ss", "99", "-noaccurate_seek", "-i", str(tmp_path / "cam.mp4")]
    graph = export.build_graph(only, inputs, assignment, video=True, ass_file="captions.ass", audio=False).split(";\n")
    assert graph[0] == "[0:v:0]setpts=PTS+99/TB,fps=30000/1001:start_time=0,split=1[v0]"
    assert graph[1].startswith("[v0]trim=start_frame=3021:end_frame=3022,setpts=PTS-STARTPTS,")
    assert graph[2] == "[vs0]concat=n=1:v=1:a=0[vcat]"
    # The captions are the timeline frame's, not frame 0's.
    assert graph[3].startswith("[vcat]settb=expr=1001/30000,setpts=N+35,subtitles=filename=captions.ass:fontsdir=fonts,")
    assert len(graph) == 4 and "[a" not in "".join(graph) and "anullsrc" not in "".join(graph)


def test_a_frame_in_the_first_second_is_not_seeked(tmp_path: Path) -> None:
    plan = planned(tmp_path, [(10, 40)], Fraction(30))
    only, inputs, _ = edit_frame.frame_plan(plan, 0)
    assert (only.segments[0].source_in, inputs[0].seek_seconds) == (10, 0)
    assert export.video_input_args(only, inputs) == ["-i", str(tmp_path / "cam.mp4")]
    assert export.build_graph(only, inputs, [0], video=True, ass_file=None, audio=False).startswith("[0:v:0]fps=30/1:start_time=0,")


def test_a_source_with_no_steady_time_origin_is_read_from_its_start_as_the_export_reads_it(tmp_path: Path) -> None:
    # MPEG-TS and MPEG-PS: no seek, the export's plain `fps`, frames counted from the first video frame.
    plan = planned(tmp_path, [(10, 40), (3000, 3100)], Fraction(30000, 1001), offset=Fraction(271, 500), steady=False)
    only, inputs, assignment = edit_frame.frame_plan(plan, 35)
    assert only.segments == [export.Segment(35, 1, "cam", 3005)]
    # Read up to a second past the frame: 0.542 + 3006 × 1001/30000 + 1.
    assert (inputs, assignment) == ([export.Input("cam", Fraction(271, 500) + Fraction(3006 * 1001, 30000) + 1)], [0])
    assert export.video_input_args(only, inputs) == ["-t", "101.842200", "-i", str(tmp_path / "cam.mp4")]
    graph = export.build_graph(only, inputs, assignment, video=True, ass_file=None, audio=False).split(";\n")
    assert graph[0] == "[0:v:0]fps=30000/1001,split=1[v0]"
    assert graph[1].startswith("[v0]trim=start_frame=3005:end_frame=3006,setpts=PTS-STARTPTS,")


def test_the_sound_is_read_when_the_export_reads_it(tmp_path: Path) -> None:
    line = ";\n[0:a:0]anullsink"
    # The second range goes back in the source, so the export opens the file again for it.
    plan = planned(tmp_path, [(100, 130), (10, 40)], Fraction(30), steady=False)
    assert export.assign_inputs(plan)[1] == [0, 1]
    assert [edit_frame.origin_chain(plan, frame) for frame in (0, 35)] == [line, line]
    # A muted item on an input of its own: the export reads that input's picture alone, unless it
    # reads the sound even when muted (S7V-118: MPEG-TS or MPEG-PS with a sound it can decode).
    plan.segments[1] = export.Segment(30, 30, "cam", 10, muted=True)
    assert [edit_frame.origin_chain(plan, frame) for frame in (0, 35)] == [line, ""]
    plan.sources["cam"] = replace(plan.sources["cam"], sound_when_muted=True)
    assert [edit_frame.origin_chain(plan, frame) for frame in (0, 35)] == [line, line]
    plan.segments[0] = export.Segment(0, 30, "cam", 100, muted=True)
    assert [edit_frame.origin_chain(plan, frame) for frame in (0, 35)] == [line, line]
    # In source order both ranges share one input, and its sound is read for the first.
    shared = planned(tmp_path, [(10, 40), (100, 130)], Fraction(30), steady=False)
    shared.segments[1] = export.Segment(30, 30, "cam", 100, muted=True)
    assert [edit_frame.origin_chain(shared, frame) for frame in (0, 35)] == [line, line]
    # Nothing to read, or a container whose time origin does not move.
    assert edit_frame.origin_chain(planned(tmp_path, [(10, 40)], Fraction(30), steady=False, sound=False), 0) == ""
    assert edit_frame.origin_chain(planned(tmp_path, [(10, 40)], Fraction(30)), 0) == ""


def test_the_export_graph_is_unchanged(tmp_path: Path) -> None:
    plan = planned(tmp_path, [(10, 40), (5, 20)], Fraction(30))
    inputs, assignment = export.assign_inputs(plan)
    graph = export.build_graph(plan, inputs, assignment, video=True, ass_file=None)
    assert "start_time" not in graph and "[0:v:0]fps=30/1,split=1[v0]" in graph
    assert "[vs0][as0][vs1][as1]concat=n=2:v=1:a=1[vcat][amix]" in graph and ",setpts=N,setparams=" in graph
    assert export.video_input_args(plan, inputs)[:2] == ["-t", "2.333333"]


def test_a_ramp_frame_gets_its_own_still_zoom(tmp_path: Path) -> None:
    plan = planned(tmp_path, [(0, 30)], Fraction(30))
    plan.segments[0] = export.Segment(0, 30, "cam", 0, zoom=Zoom(2.0, 0.5, 0.3, ramp_frames=4))
    scales = [edit_frame.frame_plan(plan, frame)[0].segments[0].zoom for frame in (0, 1, 4, 29)]
    assert [(zoom.scale, zoom.ramp_frames) for zoom in scales if zoom] == [(1.0, 0), (1.25, 0), (2.0, 0), (2.0, 0)]


def test_a_gap_frame_reads_no_file(tmp_path: Path) -> None:
    plan = planned(tmp_path, [(0, 30)], Fraction(30))
    plan.segments.insert(0, export.Segment(0, 5))
    only, inputs, assignment = edit_frame.frame_plan(plan, 3)
    assert (only.segments, inputs, assignment) == ([export.Segment(3, 1)], [], [None])


@pytest.mark.parametrize(
    ("canvas", "max_side", "size"),
    [((1080, 1920), 960, (540, 960)), ((1920, 1080), 960, (960, 540)), ((1080, 1080), 960, (960, 960)),
     ((180, 320), 960, (180, 320)), ((1080, 1920), 1920, (1080, 1920)), ((1000, 3000), 100, (33, 100))],
)
def test_still_size_scales_the_long_side_down_only(canvas: tuple[int, int], max_side: int, size: tuple[int, int]) -> None:
    assert edit_frame.still_size(*canvas, max_side) == size


# --- Tier 1: the picture -----------------------------------------------------------------------


def test_edit_frame_matches_export_frame(clip_30: Path, tmp_path: Path) -> None:
    edit = make_edit(
        source=clip_30, ranges=[(20, 50), (150, 200), (60, 90)], fps=Fraction(30), duration_frames=240, width=W, height=H,
        captions=captions((0, 20, "one two"), (25, 60, "three four"), (95, 110, "five")),
    )
    # First and last frame, each side of both cuts (the second goes back in the source), and a
    # caption's first and last frame with the frames just outside it.
    frames = [0, 1, 19, 20, 24, 25, 29, 30, 59, 60, 79, 80, 94, 95, 109]
    stills = assert_frames_match(edit, frames, tmp_path)
    assert len(set(stills.values())) == len(frames)
    # The captions were drawn: without them the frame differs.
    bare = make_edit(source=clip_30, ranges=[(20, 50), (150, 200), (60, 90)], fps=Fraction(30), duration_frames=240, width=W, height=H)
    assert still_pixels(Path(render(bare, 25, tmp_path / "bare", maxSide=1920)["path"])) != stills[25]


def test_transcript_track_captions_are_drawn_as_the_export_draws_them(clip_30: Path, tmp_path: Path) -> None:
    bare = make_edit(source=clip_30, ranges=[(20, 50), (150, 200)], fps=Fraction(30), duration_frames=240, width=W, height=H)
    words = [{"text": text, "startFrame": start, "endFrame": start + 6} for text, start in (("alpha", 22), ("beta", 30), ("gamma", 160))]
    transcript = {"media": "cam", "fps": {"num": 30, "den": 1}, "words": words}
    items = transcript_caption_items(export.plan_segments(bare, W, H), {"cam": transcript})
    edit = make_edit(source=clip_30, ranges=[(20, 50), (150, 200)], fps=Fraction(30), duration_frames=240, width=W, height=H, captions=items)
    stills = assert_frames_match(edit, [2, 12, 40], tmp_path)
    assert stills[2] != still_pixels(Path(render(bare, 2, tmp_path / "bare", maxSide=1920)["path"]))


def test_zoomed_frames_match_the_export(clip_30: Path, tmp_path: Path) -> None:
    edit = make_edit(source=clip_30, ranges=[(20, 50), (100, 140)], fps=Fraction(30), duration_frames=240, width=W, height=H)
    edit["tracks"][0]["items"][0]["zoom"] = {"scale": 1.5, "anchorX": 0.4, "anchorY": 0.3, "rampFrames": 0}
    edit["tracks"][0]["items"][1]["zoom"] = {"scale": 2.0, "anchorX": 0.5, "anchorY": 0.35, "rampFrames": 6}
    # A still zoom, then each frame of the ramp (30 is unzoomed, 36 the target) and the hold.
    assert_frames_match(edit, [0, 29, *range(30, 38), 69], tmp_path)


def test_the_default_picture_is_at_most_960_on_its_long_side(tmp_path: Path) -> None:
    source = moving_clip(tmp_path / "wide.mp4", "30", 1)
    edit = make_edit(source=source, ranges=[(0, 20)], fps=Fraction(30), duration_frames=30, width=1920, height=1080)
    result = render(edit, 7, tmp_path)
    assert (result["width"], result["height"], result["timelineFrame"]) == (960, 540, 7)
    assert still_pixels(Path(result["path"])) == reference_stills(edit, [7], tmp_path, max_side=960)[7]
    assert (render(edit, 7, tmp_path, maxSide=320)["width"], render(edit, 7, tmp_path, maxSide=1920)["width"]) == (320, 1920)


def test_the_still_is_rec_709_tv_range_rgb(tmp_path: Path) -> None:
    # Not through `reference_stills`, which shares `still_chain`: a flat Y 120, Cb 90, Cr 200 with no
    # colour tags is RGB (250, 91, 41) in Rec.709 TV range. BT.601 would give (236, 77, 44); full
    # range is as far off.
    source = make_clip(
        tmp_path / "flat.mkv", "color=c=black:s=64x64:r=30:d=1,format=yuv420p,geq=lum=120:cb=90:cr=200", ["-c:v", "ffv1"]
    )
    edit = make_edit(source=source, ranges=[(0, 10)], fps=Fraction(30), duration_frames=30, width=64, height=64, has_audio=False)
    pixels = still_pixels(Path(render(edit, 4, tmp_path)["path"]))
    assert len(pixels) == 64 * 64 * 3
    for channel, wanted in enumerate((250, 91, 41)):
        values = set(pixels[channel::3])
        assert min(values) >= wanted - 2 and max(values) <= wanted + 2, (channel, sorted(values))


# --- Tier 2 ------------------------------------------------------------------------------------


def test_gap_frame(clip_30: Path, tmp_path: Path) -> None:
    edit = make_edit(source=clip_30, ranges=[(20, 50), (60, 90)], fps=Fraction(30), duration_frames=240, width=W, height=H,
                     captions=captions((32, 38, "in the gap")))
    edit["tracks"][0]["items"][1]["start"] += 10
    stills = assert_frames_match(edit, [29, 30, 34, 39, 40], tmp_path)
    # Black with nothing on it, and black with the caption.
    assert set(stills[30]) == {0} and stills[34] != stills[30] and stills[39] == stills[30]


def test_first_and_last_frame(clip_30: Path, tmp_path: Path) -> None:
    edit = make_edit(source=clip_30, ranges=[(0, 30), (210, 240)], fps=Fraction(30), duration_frames=240, width=W, height=H)
    assert_frames_match(edit, [0, 59], tmp_path)


def test_frame_past_the_end(clip_30: Path, tmp_path: Path) -> None:
    edit = make_edit(source=clip_30, ranges=[(0, 30)], fps=Fraction(30), duration_frames=240, width=W, height=H)
    with pytest.raises(rpc.RpcError) as raised:
        render(edit, 30, tmp_path)
    assert (raised.value.code, raised.value.message) == (rpc.INVALID_PARAMS, "the frame is past the end of the edit")
    assert list(tmp_path.glob("*.png*")) == []


def test_a_clip_shorter_than_the_edit_fails_plainly(tmp_path: Path) -> None:
    source = moving_clip(tmp_path / "short.mp4", "30", 1)
    edit = make_edit(source=source, ranges=[(0, 300)], fps=Fraction(30), duration_frames=300, width=W, height=H)
    with pytest.raises(rpc.RpcError) as raised:
        render(edit, 200, tmp_path)
    assert raised.value.code == rpc.MEDIA_ERROR
    assert list(tmp_path.glob("*.png*")) == []


@pytest.mark.parametrize(
    ("source_fps", "edit_fps", "offset", "ranges"),
    [
        # 23.976 in 30, the picture starting 0.542 s in: source frame 400 lands exactly between
        # grid frames 500 and 501 (plus the 16 of the offset), where the rounding must be the export's.
        ("24000/1001", Fraction(30), "0.542", [(480, 520), (2, 14), (236, 248)]),
        # 25 in 29.97: grid frame 99 is 0.0005 of a frame from a rounding edge.
        ("25", Fraction(30000, 1001), "0.1", [(85, 105), (0, 6), (170, 180)]),
        ("30000/1001", Fraction(24000, 1001), None, [(100, 124), (30, 40)]),
    ],
)
def test_odd_fps_media(tmp_path: Path, source_fps: str, edit_fps: Fraction, offset: str | None, ranges: list[tuple[int, int]]) -> None:
    source = moving_clip(tmp_path / "odd.mp4", source_fps, 20, offset=offset)
    edit = make_edit(source=source, ranges=ranges, fps=edit_fps, duration_frames=10_000, width=W, height=H)
    total = sum(end - start for start, end in ranges)
    assert_frames_match(edit, list(range(total)), tmp_path)


@pytest.mark.parametrize(
    ("name", "source_fps", "edit_fps", "offset", "muted"),
    [
        # FFmpeg times these files from the earliest stream it reads, and re-bases them after a seek.
        # Same rate, past the first second, where a seek showed a frame up to 43 away.
        ("cam.ts", "30", Fraction(30), None, False),
        # The sound starts 0.31 s before the picture: the picture alone would start on another tick,
        # and at another rate than the edit's a third of the frames would be a neighbour.
        ("cam.ts", "25", Fraction(30), "0.31", False),
        # Muted, the export still reads the sound (S7V-118), and so does the still.
        ("cam.ts", "24000/1001", Fraction(30), "0.71", True),
        ("cam.mpg", "25", Fraction(30000, 1001), "0.31", False),
    ],
)
def test_mpeg_ts_and_ps_media(
    tmp_path: Path, tool_runs: ToolRuns, name: str, source_fps: str, edit_fps: Fraction, offset: str | None, muted: bool
) -> None:
    source = moving_clip(tmp_path / name, source_fps, 8, offset=offset, codecs=MPEG2_MP2)
    assert not export._probe_source(str(source), JobContext.detached()).steady_origin
    ranges = [(96, 110), (2, 12), (150, 160)]
    edit = make_edit(source=source, ranges=ranges, fps=edit_fps, duration_frames=10_000, width=W, height=H)
    for item in edit["tracks"][0]["items"]:
        item["muted"] = muted
    tool_runs.clear()
    stills = assert_frames_match(edit, list(range(34)), tmp_path)
    assert len(set(stills.values())) > 25
    if muted:
        # The same pictures as heard: muting changes only the sound.
        for item in edit["tracks"][0]["items"]:
            item["muted"] = False
        heard = reference_stills(edit, list(range(34)), tmp_path)
        assert [frame for frame in range(34) if stills[frame] != heard[frame]] == []
    # The first range is seeked on the file's own timestamps; the second, in the first second, is not.
    assert ["-copyts" in args for args in tool_runs.renders] == [True] * 14 + [False] * 10 + [True] * 10



def broken_sound(path: Path, how: str) -> Path:
    """A clip whose sound FFmpeg can't decode, its sound starting before the picture: an MPEG-TS
    whose AC-3 track has no packets or only zeros, or an AVI whose sound has an unknown format tag."""
    assert FFMPEG is not None
    codecs = ["-c:v", "mpeg4", "-q:v", "5", "-c:a", "pcm_s16le"] if how == "avi" else [*MPEG2_MP2[:-1], "ac3"]
    moving_clip(path, "24000/1001", 8, offset="0.71", codecs=codecs)
    data = bytearray(path.read_bytes())
    if how == "avi":
        # The sound's WAVEFORMATEX follows its `strf` header; PCM's tag 1 becomes an unknown one.
        at = data.index(b"strf", data.index(b"auds")) + 8
        data[at : at + 2] = (0x7777).to_bytes(2, "little")
        path.write_bytes(bytes(data))
        return path
    pid = int(export.ffprobe_json(["-show_entries", "stream=codec_type,id", str(path)], JobContext.detached())["streams"][1]["id"], 16)
    packets = [bytes(data[at : at + 188]) for at in range(0, len(data), 188)]
    kept = []
    for packet in packets:
        if ((packet[1] & 0x1F) << 8 | packet[2]) != pid:
            kept.append(packet)
        elif how == "zeros":
            # Keep the TS and PES headers, so the track is there, and zero the AC-3 frames.
            start = 4 + (packet[4] + 1 if packet[3] & 0x20 else 0)
            if packet[1] & 0x40:
                start += 9 + packet[start + 8]
            kept.append(packet[:start] + bytes(188 - start))
    path.write_bytes(b"".join(kept))
    return path


@pytest.mark.parametrize("how", ["empty", "zeros", "avi"])
def test_a_muted_clip_whose_sound_cant_be_decoded_keeps_the_picture_alone(tmp_path: Path, how: str) -> None:
    # S7V-118: the sound of such a clip is never read for a muted item, so its export and its
    # comment pictures work as before, the picture alone setting the time origin.
    source = broken_sound(tmp_path / ("cam.avi" if how == "avi" else "cam.ts"), how)
    probed = export._probe_source(str(source), JobContext.detached())
    assert probed.has_audio and not probed.sound_when_muted
    edit = make_edit(source=source, ranges=[(150, 170), (40, 50)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    for item in edit["tracks"][0]["items"]:
        item["muted"] = True
    assert_frames_match(edit, list(range(30)), tmp_path)
    if export.capabilities(JobContext.detached()).videotoolbox:
        out = tmp_path / "export.mp4"
        export._render({"edit": edit, "projectDir": str(tmp_path), "outputPath": str(out)}, JobContext.detached())
        assert out.stat().st_size > 0

# --- S7V-117: the seek in MPEG-TS and MPEG-PS -----------------------------------------------------


def test_a_transport_stream_is_seeked_on_its_own_timestamps(tmp_path: Path, tool_runs: ToolRuns) -> None:
    # A minute in: the base decoded the whole minute; the seek keeps the file's timestamps.
    source = ts_clip(tmp_path / "cam.ts", "24000/1001", 62)
    edit = make_edit(source=source, ranges=[(1770, 1800)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    frames = [0, 13, 29]
    wanted = reference_stills(edit, frames, tmp_path)
    tool_runs.clear()
    stills = {frame: still_pixels(Path(render(edit, frame, tmp_path, maxSide=edit_frame.MAX_SIDE)["path"])) for frame in frames}
    assert [frame for frame in frames if stills[frame] != wanted[frame]] == []
    assert len(tool_runs.renders) == len(frames)
    for args in tool_runs.renders:
        seek = float(args[args.index("-ss") + 1])
        assert "-copyts" in args and "-t" not in args and 57 < seek < 60, args
    # One scan serves the clip's next pictures, until the file changes.
    assert len(tool_runs.scans) == 1
    render(edit, 20, tmp_path)
    assert len(tool_runs.scans) == 1
    os.utime(source, ns=(source.stat().st_atime_ns, source.stat().st_mtime_ns + 1_000_000))
    render(edit, 20, tmp_path)
    assert len(tool_runs.scans) == 2


def clock(audio_start: Fraction | None = Fraction(14, 10)) -> export.FileClock:
    tick = Fraction(1, 90_000)
    return export.FileClock(Fraction(14, 10), Fraction(213, 100), 0, tick, audio_start, 1 if audio_start is not None else None, tick)


def video_packets(seconds: int, gop: int = 12, rate: Fraction = Fraction(24000, 1001), start: Fraction = Fraction(213, 100)) -> list[edit_frame.Packet]:
    """Video packets in decode order: a keyframe every ``gop`` frames, decode times a frame early."""
    return [
        edit_frame.Packet(0, start + index / rate, start + (index - 1) / rate, index % gop == 0) for index in range(int(seconds * rate))
    ]


def plan_seek(
    clock: export.FileClock, heard: bool, packets: list[edit_frame.Packet], want: Fraction, first_picture: Fraction | None = None
) -> edit_frame.SeekPlan | None:
    """``seek_plan`` on a scan of ``packets``, the first picture decoded at the video's start
    unless ``first_picture`` says otherwise."""
    scan = edit_frame.summarize(clock, packets, clock.video_start if first_picture is None else first_picture)
    return edit_frame.seek_plan(clock, heard, scan, want)


def test_the_seek_goes_to_the_keyframe_a_second_before_the_frame() -> None:
    packets = video_packets(20)
    # Heard: the origin is the sound's start, 1.4 s; 10 s after it is 11.4 s on the file's clock.
    plan = plan_seek(clock(), True, packets, Fraction(10))
    assert plan is not None and plan.origin == Fraction(14, 10)
    keyframes = [packet for packet in packets if packet.key and packet.pts is not None and packet.pts <= Fraction(104, 10)]
    at = keyframes[-1]
    assert at.dts is not None and plan.seek_from == Fraction(int((at.dts - Fraction(14, 10)) * 1_000_000), 1_000_000)
    assert plan.keyframe == at.pts
    # Muted: the picture's own start is the origin, so the same 10 s is later on the file's clock.
    muted = plan_seek(clock(), False, packets, Fraction(10))
    assert muted is not None and muted.origin == Fraction(213, 100) and muted.seek_from > plan.seek_from
    # Inside the first second there is no keyframe early enough: read from the start.
    assert plan_seek(clock(), True, packets, Fraction(1, 2)) is None
    # A file that does not start on a keyframe at the picture's start (cut mid-GOP): the export
    # counts from the first frame it decodes, later than the first packet.
    assert plan_seek(clock(), True, packets[5:], Fraction(10)) is None
    assert plan_seek(clock(), True, packets[12:], Fraction(10)) is None
    # A file with no keyframe flags at all is read from the start.
    assert plan_seek(clock(), True, [replace(packet, key=False) for packet in packets], Fraction(10)) is None
    # The first packet is a keyframe at the picture's start, but the first decoded picture comes
    # later (an H.264 capture cut at a recovery point), or was never decoded.
    assert plan_seek(clock(), True, packets, Fraction(10), first_picture=Fraction(288, 100)) is None
    assert edit_frame.seek_plan(clock(), True, edit_frame.summarize(clock(), packets), Fraction(10)) is None
    assert edit_frame.seek_plan(clock(), True, edit_frame.NO_SEEK, Fraction(10)) is None


def test_a_timestamp_jump_reads_from_the_start() -> None:
    packets = video_packets(20)
    forward = packets[:200] + [replace(packet, pts=packet.pts + 60, dts=packet.dts + 60) for packet in packets[200:] if packet.pts and packet.dts]
    back = packets[:200] + [replace(packet, pts=packet.pts - 3, dts=packet.dts - 3) for packet in packets[200:] if packet.pts and packet.dts]
    assert plan_seek(clock(), True, packets, Fraction(15)) is not None
    assert plan_seek(clock(), True, forward, Fraction(15)) is None
    assert plan_seek(clock(), True, back, Fraction(15)) is None
    # A step back in the picture anywhere, however small or far after the frame: FFmpeg's seek
    # searches the whole file by timestamp and could land in the later recording.
    assert plan_seek(clock(), True, back, Fraction(5)) is None
    late = packets + [replace(packet, pts=packet.pts + 15, dts=packet.dts + 15) for packet in video_packets(5) if packet.pts and packet.dts]
    assert plan_seek(clock(), True, late, Fraction(5)) is None
    tiny = packets[:300] + [replace(packet, dts=packet.dts - Fraction(1, 20)) for packet in packets[300:] if packet.dts]
    assert plan_seek(clock(), True, tiny, Fraction(5)) is None
    # A jump forward well after the frame keeps the seek (the timestamps still rise); within 5 s
    # of it, the export may have read past the jump.
    assert plan_seek(clock(), True, forward, Fraction(2)) is not None
    assert plan_seek(clock(), True, forward, Fraction(5)) is None
    # The picture's timestamps stop short of the frame, before the file's end.
    assert plan_seek(clock(), True, packets[:200], Fraction(15)) is None
    # A frame in the file's last second: the scan ends at the file's end, which is no jump.
    ending = replace(clock(), end=(packets[199].pts or 0) + Fraction(1, 24))
    assert plan_seek(ending, True, packets[:200], Fraction(91, 10)) is not None
    assert plan_seek(ending, True, packets[:150], Fraction(91, 10)) is None
    # FFmpeg leaves a step back of 0.1 s or less alone, in the export as with `-copyts`.
    small = packets + [edit_frame.Packet(1, Fraction(14, 10) + index / 50 - (Fraction(21, 1000) if index >= 300 else 0), None, True) for index in range(500)]
    small = [replace(packet, dts=packet.pts) if packet.stream == 1 else packet for packet in small]
    assert plan_seek(clock(), True, small, Fraction(15)) is not None
    # A jump in the sound counts only when the export reads the sound.
    sound = [edit_frame.Packet(1, Fraction(14, 10) + index / 50, Fraction(14, 10) + index / 50, True) for index in range(500)]
    sound[300:] = [replace(packet, dts=(packet.dts or 0) + 30) for packet in sound[300:]]
    assert plan_seek(clock(), True, packets + sound, Fraction(15)) is None
    assert plan_seek(clock(), False, packets + sound, Fraction(15)) is not None
    # Picture and sound starting far apart.
    assert edit_frame.seek_plan(clock(Fraction(-20)), True, packets, Fraction(15)) is None


def test_the_first_decoded_frame_must_come_before_the_frame() -> None:
    seek = edit_frame.SeekPlan(Fraction(14, 10), Fraction(8))
    report = b"[Parsed_showinfo_0 @ 0x1] config in time_base: 1/90000, frame_rate: 24000/1001\n[Parsed_showinfo_0 @ 0x1] n:   0 pts: %d pts_time:1\n"
    # Frame 300 at 30 fps is 10 s after the origin: the first frame must be at 9.9667 s or before.
    assert edit_frame.first_frame_in_time(report % (126_000 + 897_000), seek, 300, Fraction(30))
    assert not edit_frame.first_frame_in_time(report % (126_000 + 897_001), seek, 300, Fraction(30))
    assert not edit_frame.first_frame_in_time(b"no frame", seek, 300, Fraction(30))
    # And no later than the keyframe the seek went to: a decoder waiting for an intra refresh to
    # complete, or a seek that landed on another keyframe.
    keyed = replace(seek, keyframe=Fraction(9))
    assert edit_frame.first_frame_in_time(report % 810_000, keyed, 300, Fraction(30))
    assert not edit_frame.first_frame_in_time(report % 810_001, keyed, 300, Fraction(30))


@pytest.mark.parametrize(
    ("name", "source_fps", "extra", "ranges"),
    [
        # A keyframe every 6.25 s: a one-second head start alone would land on the next one.
        ("gop.ts", "24000/1001", ["-c:v", "mpeg2video", "-q:v", "5", "-g", "150", "-sc_threshold", "1000000000", "-bf", "2", "-c:a", "mp2"], [(300, 330), (420, 440)]),
        # The 33-bit timestamps wrap about 10.7 s in, between the seek and the frame.
        ("wrap.ts", "25", ["-output_ts_offset", "95433"], [(310, 340), (360, 380)]),
    ],
)
def test_long_keyframe_gaps_and_wrapped_timestamps_are_seeked_exactly(
    tmp_path: Path, tool_runs: ToolRuns, name: str, source_fps: str, extra: list[str], ranges: list[tuple[int, int]]
) -> None:
    codecs = extra if "mpeg2video" in extra else [*MPEG2_MP2, *extra]
    source = moving_clip(tmp_path / name, source_fps, 20, offset="0.71", codecs=codecs)
    for muted in (False, True):
        edit = make_edit(source=source, ranges=ranges, fps=Fraction(30), duration_frames=10_000, width=W, height=H)
        for item in edit["tracks"][0]["items"]:
            item["muted"] = muted
        tool_runs.clear()
        total = sum(end - start for start, end in ranges)
        assert_frames_match(edit, list(range(total)), tmp_path)
        assert all("-copyts" in args for args in tool_runs.renders), name


def test_a_timestamp_jump_is_read_from_the_start(tmp_path: Path, tool_runs: ToolRuns) -> None:
    # Two recordings joined: the second starts 60 s later on the file's clock. The export lets
    # FFmpeg mend the jump; the seek can't, so the frame is read the export's way.
    first = ts_clip(tmp_path / "a.ts", "25", 6)
    second = moving_clip(tmp_path / "b.ts", "25", 6, codecs=[*MPEG2_MP2, "-output_ts_offset", "60"])
    source = tmp_path / "joined.ts"
    source.write_bytes(first.read_bytes() + second.read_bytes())
    edit = make_edit(source=source, ranges=[(240, 260)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    tool_runs.clear()
    assert_frames_match(edit, [0, 7, 19], tmp_path)
    assert len(tool_runs.scans) == 1 and tool_runs.renders and not any("-copyts" in args for args in tool_runs.renders)


def test_the_last_frames_of_a_transport_stream_are_seeked_too(tmp_path: Path, tool_runs: ToolRuns) -> None:
    # The scan ends at the file's end there, which is no timestamp jump.
    source = ts_clip(tmp_path / "cam.ts", "25", 12)
    edit = make_edit(source=source, ranges=[(340, 359)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    tool_runs.clear()
    assert_frames_match(edit, list(range(19)), tmp_path)
    assert len(tool_runs.renders) == 19 and all("-copyts" in args for args in tool_runs.renders)


def test_a_first_frame_after_the_wanted_one_is_drawn_again_from_the_start(
    tmp_path: Path, tool_runs: ToolRuns, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = ts_clip(tmp_path / "cam.ts", "25", 12)
    edit = make_edit(source=source, ranges=[(150, 170)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    seek_plan = edit_frame.seek_plan

    def too_late(*args: Any) -> edit_frame.SeekPlan | None:
        planned = seek_plan(*args)
        # Past the frame (5 s in): the first decoded frame is too late.
        return planned and replace(planned, seek_from=planned.seek_from + 3)

    monkeypatch.setattr(edit_frame, "seek_plan", too_late)
    tool_runs.clear()
    assert_frames_match(edit, [4], tmp_path)
    assert ["-copyts" in args for args in tool_runs.renders] == [True, False]


def cut(source: Path, out: Path, share: float) -> Path:
    """The bytes of ``source`` from ``share`` of the way in, on a 188-byte packet: a capture that
    starts mid-GOP."""
    data = source.read_bytes()
    out.write_bytes(data[int(len(data) * share) // 188 * 188 :])
    return out


@pytest.mark.parametrize(
    "codecs",
    [MPEG2_MP2, ["-c:v", "libx264", "-preset", "veryfast", "-g", "48", "-bf", "2", "-c:a", "aac"]],
    ids=["mpeg2", "h264"],
)
def test_a_file_that_starts_mid_gop_is_read_from_the_start(tmp_path: Path, tool_runs: ToolRuns, codecs: list[str]) -> None:
    tool = x264_ffmpeg() if "libx264" in codecs else FFMPEG
    if tool is None:
        pytest.skip("no ffmpeg here can make an H.264 clip")
    whole = moving_clip(tmp_path / "whole.ts", "24000/1001", 20, offset="0.71", codecs=codecs, tool=tool)
    source = cut(whole, tmp_path / "capture.ts", 0.33)
    clock = export._probe_source(str(source), JobContext.detached()).clock
    assert clock is not None
    for muted in (False, True):
        edit = make_edit(source=source, ranges=[(120, 150)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
        for item in edit["tracks"][0]["items"]:
            item["muted"] = muted
        tool_runs.clear()
        assert_frames_match(edit, list(range(0, 30, 3)), tmp_path)
        assert tool_runs.renders and not any("-copyts" in args for args in tool_runs.renders)


def test_a_small_step_back_in_the_sound_keeps_the_seek(tmp_path: Path, tool_runs: ToolRuns) -> None:
    # Two recordings joined, the second's sound starting 26 ms before the first's ends: FFmpeg
    # mends only steps back over 0.1 s, so the export and the seek agree.
    first = moving_clip(tmp_path / "a.ts", "25", 6, offset="0.71", codecs=MPEG2_MP2)
    second = moving_clip(tmp_path / "b.ts", "25", 6, offset="0.76", codecs=[*MPEG2_MP2, "-output_ts_offset", "5.95"])
    source = tmp_path / "joined.ts"
    source.write_bytes(first.read_bytes() + second.read_bytes())
    edit = make_edit(source=source, ranges=[(150, 170), (240, 260)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    tool_runs.clear()
    assert_frames_match(edit, list(range(0, 40, 3)), tmp_path)
    assert tool_runs.renders and all("-copyts" in args for args in tool_runs.renders)


def recording(path: Path, seconds: float, *, start: str | None = None, negate: bool = False) -> Path:
    """A ``.ts`` recording; ``start`` moves its clock, ``negate`` makes its pictures unlike another's."""
    codecs = [*MPEG2_MP2, *(["-vf", "negate"] if negate else []), *(["-output_ts_offset", start] if start else [])]
    return moving_clip(path, "25", seconds, offset="0.71", codecs=codecs)


@pytest.mark.parametrize(
    ("first_seconds", "second_seconds", "start", "ranges"),
    [
        # The second recording's clock goes back 6.5 s, just after the frames, to before them.
        (10, 10, "3.5", [(255, 270), (280, 295)]),
        # The second restarts at the first's clock, 2 minutes after the frames: past what a scan
        # up to the frame would read. The seek's search by timestamp lands in it.
        (175, 60, None, [(1500, 1515), (1600, 1615)]),
    ],
    ids=["near", "far"],
)
def test_a_step_back_in_the_picture_anywhere_reads_from_the_start(
    tmp_path: Path, tool_runs: ToolRuns, first_seconds: int, second_seconds: int, start: str | None, ranges: list[tuple[int, int]]
) -> None:
    # Two recordings joined (camcorder files put end to end): the export mends the step; FFmpeg's
    # seek, searching the whole file by timestamp, could land in the second.
    first = recording(tmp_path / "a.ts", first_seconds)
    second = recording(tmp_path / "b.ts", second_seconds, start=start, negate=True)
    source = tmp_path / "joined.ts"
    source.write_bytes(first.read_bytes() + second.read_bytes())
    for muted in (False, True):
        edit = make_edit(source=source, ranges=ranges, fps=Fraction(30), duration_frames=10_000, width=W, height=H)
        for item in edit["tracks"][0]["items"]:
            item["muted"] = muted
        tool_runs.clear()
        assert_frames_match(edit, list(range(0, 30, 2)), tmp_path)
        assert tool_runs.renders and not any("-copyts" in args for args in tool_runs.renders)


INTRA_REFRESH = ["-c:v", "libx264", "-preset", "veryfast", "-x264-params", "intra-refresh=1:keyint=48", "-bf", "0", "-c:a", "aac"]


def test_an_intra_refresh_capture_cut_at_a_recovery_point_is_read_from_the_start(tmp_path: Path, tool_runs: ToolRuns) -> None:
    tool = x264_ffmpeg()
    if tool is None:
        pytest.skip("no ffmpeg here can make an H.264 clip")
    # H.264 with intra refresh has no IDR after its first picture; FFprobe flags each recovery
    # point a keyframe. A capture starting on one decodes its first picture 0.75 s later.
    whole = moving_clip(tmp_path / "whole.ts", "24000/1001", 20, offset="0.71", codecs=INTRA_REFRESH, tool=tool)
    source = tmp_path / "capture.ts"
    subprocess.run([tool, "-v", "error", "-y", "-ss", "8", "-i", str(whole), "-map", "0", "-c", "copy", str(source)], check=True)
    clock = export._probe_source(str(source), JobContext.detached()).clock
    assert clock is not None
    first = edit_frame.summarize(clock, edit_frame.scan_packets(str(source), clock, JobContext.detached())).first_video
    assert first is not None and first.key and first.pts == clock.video_start
    picture = edit_frame.first_picture(str(source), clock, JobContext.detached())
    assert picture is not None and picture > clock.video_start
    for muted in (False, True):
        edit = make_edit(source=source, ranges=[(150, 180)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
        for item in edit["tracks"][0]["items"]:
            item["muted"] = muted
        tool_runs.clear()
        assert_frames_match(edit, list(range(0, 30, 3)), tmp_path)
        assert tool_runs.renders and not any("-copyts" in args for args in tool_runs.renders)


def test_an_intra_refresh_recording_matches_the_export(tmp_path: Path, tool_runs: ToolRuns) -> None:
    tool = x264_ffmpeg()
    if tool is None:
        pytest.skip("no ffmpeg here can make an H.264 clip")
    # The whole recording starts on an IDR, but every later keyframe is a recovery point: after the
    # seek the decoder's first picture comes after the keyframe, so each picture is drawn again
    # from the start.
    source = moving_clip(tmp_path / "whole.ts", "24000/1001", 20, offset="0.71", codecs=INTRA_REFRESH, tool=tool)
    edit = make_edit(source=source, ranges=[(300, 330)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    tool_runs.clear()
    assert_frames_match(edit, list(range(0, 30, 3)), tmp_path)
    assert ["-copyts" in args for args in tool_runs.renders] == [True, False] * 10


def test_a_file_with_two_pictures_is_read_from_the_start(tmp_path: Path, tool_runs: ToolRuns) -> None:
    # FFmpeg's seek searches the times of a stream it picks, which might not be the one drawn.
    assert FFMPEG is not None
    source = tmp_path / "two.ts"
    subprocess.run(
        [FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=8", "-f", "lavfi", "-i", "sine=r=48000:d=8",
         "-map", "0:v", "-map", "0:v", "-map", "1:a", *MPEG2_MP2, str(source)],
        check=True,
    )
    assert export._probe_source(str(source), JobContext.detached()).clock is None
    edit = make_edit(source=source, ranges=[(150, 160)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    tool_runs.clear()
    assert_frames_match(edit, [0, 9], tmp_path)
    assert tool_runs.renders and not any("-copyts" in args for args in tool_runs.renders)


@pytest.mark.parametrize(
    "codecs",
    [
        # HDV camcorders: interlaced MPEG-2 in MPEG-TS.
        ["-c:v", "mpeg2video", "-q:v", "5", "-g", "15", "-bf", "2", "-flags", "+ildct+ilme", "-vf", "setfield=tff", "-c:a", "mp2"],
        # AVCHD camcorders: interlaced H.264 (MBAFF) in MPEG-TS.
        ["-c:v", "libx264", "-preset", "veryfast", "-g", "24", "-bf", "2", "-flags", "+ildct+ilme", "-x264-params", "tff=1", "-c:a", "aac"],
    ],
    ids=["mpeg2", "h264"],
)
def test_interlaced_camcorder_pictures_are_seeked_exactly(tmp_path: Path, tool_runs: ToolRuns, codecs: list[str]) -> None:
    tool = x264_ffmpeg() if "libx264" in codecs else FFMPEG
    if tool is None:
        pytest.skip("no ffmpeg here can make an H.264 clip")
    source = moving_clip(tmp_path / "cam.ts", "25", 20, offset="0.71", codecs=codecs, tool=tool)
    for muted in (False, True):
        edit = make_edit(source=source, ranges=[(300, 315), (450, 465)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
        for item in edit["tracks"][0]["items"]:
            item["muted"] = muted
        tool_runs.clear()
        assert_frames_match(edit, list(range(0, 30, 2)), tmp_path)
        assert tool_runs.renders and all("-copyts" in args for args in tool_runs.renders)


def test_a_failing_scan_reads_from_the_start(tmp_path: Path, tool_runs: ToolRuns, monkeypatch: pytest.MonkeyPatch) -> None:
    source = ts_clip(tmp_path / "cam.ts", "25", 12)
    edit = make_edit(source=source, ranges=[(150, 170)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)

    def fails(*_: Any, **__: Any) -> list[edit_frame.Packet]:
        raise rpc.RpcError(rpc.MEDIA_ERROR, "ffprobe could not read the media")

    monkeypatch.setattr(edit_frame, "scan_packets", fails)
    tool_runs.clear()
    assert_frames_match(edit, [4], tmp_path)
    assert ["-copyts" in args for args in tool_runs.renders] == [False]


def test_a_seeked_run_that_times_out_is_not_run_again(tmp_path: Path, tool_runs: ToolRuns, monkeypatch: pytest.MonkeyPatch) -> None:
    source = ts_clip(tmp_path / "cam.ts", "25", 12)
    edit = make_edit(source=source, ranges=[(150, 170)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    limits: list[float] = []
    run = edit_frame.run_tool_output

    def slow(tool: str, args: list[str], job: JobContext, timeout: float = ffmpeg.QUICK_TOOL_TIMEOUT, cwd: str | None = None) -> Any:
        if "frame.txt" in args:
            limits.append(timeout)
            if "-copyts" in args:
                raise ffmpeg.ToolTimedOut(tool)
        return run(tool, args, job, timeout, cwd)

    monkeypatch.setattr(edit_frame, "run_tool_output", slow)
    with pytest.raises(rpc.RpcError) as raised:
        render(edit, 4, tmp_path)
    assert (raised.value.code, raised.value.message) == (rpc.TOOL_TIMEOUT, "ffmpeg took too long")
    # One render, inside the picture's own limit; the read from the start was not tried after it.
    assert len(limits) == 1 and 0 < limits[0] <= ffmpeg.QUICK_TOOL_TIMEOUT
    assert list(tmp_path.glob("*.png*")) == []


def test_the_whole_picture_keeps_to_one_time_limit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = ts_clip(tmp_path / "cam.ts", "25", 12)
    edit = make_edit(source=source, ranges=[(150, 170)], fps=Fraction(30), duration_frames=10_000, width=W, height=H)
    monkeypatch.setattr(edit_frame, "FRAME_SECONDS", 0)
    with pytest.raises(rpc.RpcError) as raised:
        render(edit, 4, tmp_path)
    assert raised.value.message == "ffmpeg took too long"


def test_mp4_and_matroska_keep_the_seek(clip_30: Path, tmp_path: Path) -> None:
    job = JobContext.detached()
    matroska = moving_clip(tmp_path / "cam.mkv", "30", 1)
    assert export._probe_source(str(clip_30), job).steady_origin and export._probe_source(str(matroska), job).steady_origin


def test_output_rules(clip_30: Path, tmp_path: Path) -> None:
    edit = make_edit(source=clip_30, ranges=[(0, 30)], fps=Fraction(30), duration_frames=240, width=W, height=H)
    for bad in ("frame.png", str(tmp_path / "frame.jpg")):
        with pytest.raises(rpc.RpcError) as raised:
            edit_frame._frame({"edit": edit, "projectDir": str(tmp_path), "timelineFrame": 0, "outputPath": bad}, JobContext.detached())
        assert raised.value.code == rpc.INVALID_PARAMS
    # The folder is made, and a second render replaces the first.
    target = tmp_path / "cache" / "frames" / "a.png"
    for frame in (3, 4):
        edit_frame._frame({"edit": edit, "projectDir": str(tmp_path), "timelineFrame": frame, "outputPath": str(target)}, JobContext.detached())
    assert still_pixels(target) == reference_stills(edit, [4], tmp_path)[4]
    assert [path.name for path in target.parent.iterdir()] == ["a.png"]


def test_over_the_wire(clip_30: Path, tmp_path: Path) -> None:
    wire = Wire()
    try:
        edit = make_edit(source=clip_30, ranges=[(0, 30)], fps=Fraction(30), duration_frames=240, width=W, height=H)
        params = {"edit": edit, "projectDir": str(tmp_path), "timelineFrame": 12, "outputPath": str(tmp_path / "f.png")}
        assert wire.call("edit.frame", params)["result"] == {"path": str(tmp_path / "f.png"), "timelineFrame": 12, "width": W, "height": H}
        assert wire.call("edit.frame", {**params, "maxSide": 4000})["error"]["code"] == rpc.INVALID_PARAMS
        assert wire.call("edit.frame", {**params, "timelineFrame": 1.5})["error"]["code"] == rpc.INVALID_PARAMS
    finally:
        wire.close()
