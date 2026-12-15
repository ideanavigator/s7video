# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""Golden ``export-muted-parity`` (S7V-118): muting a camcorder clip changes only its sound.

FFmpeg starts an MPEG-TS or MPEG-PS input's clock at the earliest stream it reads. With the sound
starting before the picture, an export that read the picture alone for a muted clip started it on
another tick, and ``fps`` drew up to a third of the frames of a source at another rate than the
edit's as a neighbour. The export now reads such a clip's sound whether or not it is heard.

Synthetic clips with sound before the picture, made by the test: MPEG-2 and MP2 in MPEG-TS at
23.976 and 29.97 fps and in MPEG-PS at 25 fps, H.264 and AAC in MPEG-TS at 23.976 (when an FFmpeg
here has libx264), and H.264 and AC-3 in ``.m2ts`` at 29.97 (AVCHD-like). Each goes in a 30 fps
edit of three items: two of one input in source order, then one back in the source (another
input). Each clip is exported heard, every item muted, and with one input partly heard and the
other muted:

- (a) **every frame bit for bit** the same, muted against heard, on the export's own filter graph
  run losslessly (``reference_stills``), and the clip's frames differ from their neighbours, so a
  one-frame shift would show;
- (b) ``edit.frame``'s picture of every frame of the muted edit is the heard export's frame, bit
  for bit;
- (c) ``export.render``'s H.264 file, muted against heard: every fourth frame unlike its
  neighbours is closer to the same frame than to either neighbour (SSIM), with the export times
  printed.

No stored reference. Run with ``pnpm test:golden -- export-muted-parity``.
"""

from __future__ import annotations

import os
import re
import subprocess
import time
from fractions import Fraction
from pathlib import Path
from typing import Any

import harness
import pytest
from export_support import make_edit, reference_stills, still_pixels

from s7engine.jobs import JobContext
from s7engine.methods import edit_frame, export

WIDTH, HEIGHT = 540, 960
RATE = Fraction(30)
#: Two items of one input in source order, then one back in the source: 120 frames.
RANGES = [(150, 190), (200, 240), (60, 100)]
TOTAL = sum(end - start for start, end in RANGES)
MUTINGS = {"muted": [True, True, True], "mixed": [True, False, True]}
MPEG2 = ["-c:v", "mpeg2video", "-q:v", "4", "-g", "15", "-bf", "2", "-c:a", "mp2"]
H264 = ["-c:v", "libx264", "-preset", "veryfast", "-g", "24", "-bf", "2"]
#: name: (file, source rate, picture's delay after the sound, codecs, needs libx264)
CLIPS: dict[str, tuple[str, str, str, list[str], bool]] = {
    "ts-23.976": ("cam.ts", "24000/1001", "0.71", MPEG2, False),
    "ps-25": ("cam.mpg", "25", "0.31", MPEG2, False),
    "ts-29.97": ("cam.ts", "30000/1001", "0.43", MPEG2, False),
    "ts-h264-23.976": ("cam.ts", "24000/1001", "0.71", [*H264, "-c:a", "aac"], True),
    "m2ts-h264-ac3-29.97": ("cam.m2ts", "30000/1001", "0.52", [*H264, "-c:a", "ac3"], True),
}


@pytest.fixture(autouse=True)
def engine_tools(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    disk = os.statvfs(tmp_path)
    assert disk.f_bavail * disk.f_frsize > 5 * 2**30, "under 5 GB free; not rendering"
    monkeypatch.setenv("S7_FFMPEG", harness._tool("ffmpeg"))
    monkeypatch.setenv("S7_FFPROBE", harness._tool("ffprobe"))


def _x264() -> str | None:
    """An FFmpeg with libx264 to make an H.264 clip: the one under test or the developer's."""
    for tool in (harness._tool("ffmpeg"), "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"):
        if Path(tool).exists() and b"libx264" in subprocess.run([tool, "-hide_banner", "-encoders"], capture_output=True).stdout:
            return tool
    return None


def _clip(tmp_path: Path, case: str) -> Path:
    name, rate, offset, codecs, x264 = CLIPS[case]
    tool = _x264() if x264 else harness._tool("ffmpeg")
    if tool is None:
        pytest.skip("no ffmpeg here can make an H.264 clip")
    path = tmp_path / name
    subprocess.run(
        [tool, "-v", "error", "-y", "-itsoffset", offset, "-f", "lavfi", "-i",
         f"testsrc2=s={WIDTH // 2}x{HEIGHT // 2}:r={rate}:d=10,scale={WIDTH}:{HEIGHT}", "-f", "lavfi", "-i", "sine=r=48000:d=10",
         *codecs, str(path)],
        check=True,
    )
    assert not export._probe_source(str(path), JobContext.detached()).steady_origin
    return path


def _edit(source: Path, muted: list[bool]) -> dict[str, Any]:
    edit = make_edit(source=source, ranges=RANGES, fps=RATE, duration_frames=290, width=WIDTH, height=HEIGHT)
    for item, flag in zip(edit["tracks"][0]["items"], muted, strict=True):
        item["muted"] = flag
    return edit


def _exported(edit: dict[str, Any], out: Path) -> tuple[Path, float]:
    """``export.render``'s frames as PNGs in ``out``, and the seconds the export took."""
    out.mkdir()
    video = out / "export.mp4"
    started = time.perf_counter()
    export._render({"edit": edit, "projectDir": str(out), "outputPath": str(video)}, JobContext.detached())
    took = time.perf_counter() - started
    subprocess.run([harness._tool("ffmpeg"), "-v", "error", "-i", str(video), "-fps_mode", "passthrough", str(out / "%04d.png")], check=True)
    return out, took


def _ssim(a: Path, b: Path) -> float:
    run = subprocess.run(
        [harness._tool("ffmpeg"), "-hide_banner", "-i", str(a), "-i", str(b), "-filter_complex", "[0][1]ssim", "-f", "null", "-"],
        capture_output=True, text=True, check=True,
    )
    found = re.findall(r"All:([0-9.]+|inf)", run.stderr)[-1]
    return 1.0 if found == "inf" else float(found)


@pytest.mark.parametrize("case", list(CLIPS))
def test_muting_a_camcorder_clip_keeps_its_picture(tmp_path: Path, capsys: pytest.CaptureFixture[str], case: str) -> None:
    source = _clip(tmp_path, case)
    frames = list(range(TOTAL))
    heard = reference_stills(_edit(source, [False, False, False]), frames, tmp_path)
    # A one-frame shift would show: 23.976 or 25 in 30 repeats a frame every fifth or sixth.
    assert sum(heard[frame] != heard[frame + 1] for frame in frames[:-1]) > TOTAL * 3 // 4

    # (a) The export's lossless picture, muted and mixed against heard.
    for muting, flags in MUTINGS.items():
        other = reference_stills(_edit(source, flags), frames, tmp_path)
        assert [frame for frame in frames if other[frame] != heard[frame]] == [], muting

    # (b) `edit.frame`, every frame of the muted edit.
    muted = _edit(source, MUTINGS["muted"])
    wrong = []
    for frame in frames:
        target = tmp_path / f"still-{frame}.png"
        edit_frame._frame(
            {"edit": muted, "projectDir": str(tmp_path), "timelineFrame": frame, "outputPath": str(target), "maxSide": edit_frame.MAX_SIDE},
            JobContext.detached(),
        )
        if still_pixels(target) != heard[frame]:
            wrong.append(frame)
    assert wrong == []

    # (c) The H.264 export: each muted frame is nearest the heard export's same frame.
    heard_dir, heard_seconds = _exported(_edit(source, [False, False, False]), tmp_path / "heard")
    muted_dir, muted_seconds = _exported(muted, tmp_path / "muted")
    count = len(list(heard_dir.glob("*.png")))
    assert count == len(list(muted_dir.glob("*.png"))) == TOTAL
    # Frames unlike both neighbours (a repeated frame would score the same either way), at the
    # joins and between them.
    unlike = [frame for frame in frames[1:-1] if heard[frame] != heard[frame - 1] and heard[frame] != heard[frame + 1]]
    sampled = unlike[::4]
    same = {frame: _ssim(muted_dir / f"{frame + 1:04d}.png", heard_dir / f"{frame + 1:04d}.png") for frame in sampled}
    shifted = {
        frame: max(_ssim(muted_dir / f"{frame + 1:04d}.png", heard_dir / f"{near + 1:04d}.png") for near in (frame - 1, frame + 1))
        for frame in sampled
    }
    assert [frame for frame in sampled if same[frame] <= shifted[frame]] == [], (same, shifted)
    with capsys.disabled():
        print(
            f"\nexport-muted-parity {case}: {TOTAL} frames bit-exact muted and mixed, edit.frame bit-exact muted; "
            f"H.264 SSIM same frame {min(same.values()):.4f} to {max(same.values()):.4f}, neighbour at most "
            f"{max(shifted.values()):.4f}; export heard {heard_seconds:.2f} s, muted {muted_seconds:.2f} s"
        )
