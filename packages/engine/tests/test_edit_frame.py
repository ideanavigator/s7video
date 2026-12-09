# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""`edit.frame` (S7V-082): one timeline frame, drawn by the export's own filter graph.

The reference for every picture is ``reference_stills``: the whole edit through that graph from
each source's start, sound included, as the export decodes it, never encoded. ``edit.frame`` seeks
instead, so the frames compared are the ones a seek could get wrong: after a cut, back in a source,
at another frame rate than the edit's, late in a clip, and in MPEG-TS and MPEG-PS files, where it
must not seek at all. The golden ``edit-frame-parity`` does the same on real
footage and against the H.264 export.
"""

from __future__ import annotations

import subprocess
from fractions import Fraction
from pathlib import Path
from typing import Any

import pytest
from engine_support import FFMPEG, Wire, make_clip
from export_support import make_edit, reference_stills, still_pixels

from s7engine import rpc
from s7engine.jobs import JobContext
from s7engine.methods import edit_frame, export
from s7engine.zoom import Zoom

W, H = 180, 320

pytestmark = pytest.mark.usefixtures("tools")


MPEG4_AAC = ["-c:v", "mpeg4", "-q:v", "5", "-g", "24", "-c:a", "aac"]
#: For MPEG-TS and MPEG-PS files, with B-frames; both encoders are in the bundled FFmpeg too.
MPEG2_MP2 = ["-c:v", "mpeg2video", "-q:v", "5", "-g", "15", "-bf", "2", "-c:a", "mp2"]


def moving_clip(path: Path, fps: str, seconds: float, *, offset: str | None = None, codecs: list[str] = MPEG4_AAC) -> Path:
    """``testsrc2`` (every frame differs) with sound; ``offset`` starts the picture that much later."""
    assert FFMPEG is not None
    video = ["-f", "lavfi", "-i", f"testsrc2=s=320x240:r={fps}:d={seconds}"]
    subprocess.run(
        [FFMPEG, "-v", "error", "-y", *(["-itsoffset", offset] if offset else []), *video, "-f", "lavfi", "-i",
         f"sine=r=48000:d={seconds}", *codecs, str(path)],
        check=True,
    )
    return path


@pytest.fixture(scope="module")
def clip_30(tmp_path_factory: pytest.TempPathFactory) -> Path:
    if FFMPEG is None:
        pytest.skip("needs ffmpeg")
    return moving_clip(tmp_path_factory.mktemp("edit-frame") / "cam.mp4", "30", 8)


def captions(*spans: tuple[int, int, str]) -> list[dict[str, Any]]:
    return [{"id": f"c{index}", "start": start, "duration": end - start, "text": text} for index, (start, end, text) in enumerate(spans)]


def render(edit: dict[str, Any], frame: int, out: Path, **params: Any) -> dict[str, Any]:
    target = out / f"f{frame}.png"
    return edit_frame._frame(
        {"edit": edit, "projectDir": str(out), "timelineFrame": frame, "outputPath": str(target), **params}, JobContext.detached()
    )


def assert_frames_match(edit: dict[str, Any], frames: list[int], out: Path, **params: Any) -> dict[int, bytes]:
    """Every frame's still is the export graph's frame, bit for bit; returns the stills' pixels."""
    wanted = reference_stills(edit, frames, out, transcripts=params.get("transcripts"))
    stills = {frame: still_pixels(Path(render(edit, frame, out, maxSide=edit_frame.MAX_SIDE, **params)["path"])) for frame in frames}
    wrong = [frame for frame in frames if stills[frame] != wanted[frame]]
    assert not wrong, wrong
    return stills


# --- The one-frame plan (no FFmpeg) ---------------------------------------------------------------


def planned(
    tmp_path: Path, ranges: list[tuple[int, int]], rate: Fraction, offset: Fraction = Fraction(0), *, steady: bool = True, sound: bool = True
) -> export.Plan:
    source = tmp_path / "cam.mp4"
    source.write_bytes(b"x")
    plan = export.plan_segments(make_edit(source=source, ranges=ranges, fps=rate, duration_frames=100_000), 1080, 1920)
    plan.sources["cam"] = export.Source(str(source), offset, sound, False, steady_origin=steady)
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
    # A muted item on an input of its own: the export reads that input's picture alone.
    plan.segments[1] = export.Segment(30, 30, "cam", 10, muted=True)
    assert [edit_frame.origin_chain(plan, frame) for frame in (0, 35)] == [line, ""]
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


def test_transcript_captions_are_drawn_as_the_export_draws_them(clip_30: Path, tmp_path: Path) -> None:
    edit = make_edit(source=clip_30, ranges=[(20, 50), (150, 200)], fps=Fraction(30), duration_frames=240, width=W, height=H)
    words = [{"text": text, "startFrame": start, "endFrame": start + 6} for text, start in (("alpha", 22), ("beta", 30), ("gamma", 160))]
    transcripts = [{"media": "cam", "fps": {"num": 30, "den": 1}, "words": words}]
    stills = assert_frames_match(edit, [2, 12, 40], tmp_path, transcripts=transcripts)
    assert stills[2] != still_pixels(Path(render(edit, 2, tmp_path / "bare", maxSide=1920)["path"]))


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
        # Muted, the export reads the picture alone, and so does the still.
        ("cam.ts", "24000/1001", Fraction(30), "0.71", True),
        ("cam.mpg", "25", Fraction(30000, 1001), "0.31", False),
    ],
)
def test_mpeg_ts_and_ps_media(tmp_path: Path, name: str, source_fps: str, edit_fps: Fraction, offset: str | None, muted: bool) -> None:
    source = moving_clip(tmp_path / name, source_fps, 8, offset=offset, codecs=MPEG2_MP2)
    assert not export._probe_source(str(source), JobContext.detached()).steady_origin
    ranges = [(96, 110), (2, 12), (150, 160)]
    edit = make_edit(source=source, ranges=ranges, fps=edit_fps, duration_frames=10_000, width=W, height=H)
    for item in edit["tracks"][0]["items"]:
        item["muted"] = muted
    stills = assert_frames_match(edit, list(range(34)), tmp_path)
    assert len(set(stills.values())) > 25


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
