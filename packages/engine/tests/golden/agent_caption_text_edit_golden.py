# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""Golden ``agent-caption-text-edit``, export half (S7V-086).

The TypeScript half (``apps/server/src/edit/agent-caption-text-edit.golden.test.ts``) fixes two
captions of ``talking-head-01`` with the agent's ``captionText`` op (one word for one, two words
for three), deletes an earlier clip, and stores the edit's clips and captions in
``references/agent-caption-text-edit.json``. This half draws that edit:

- the one-for-one caption is exactly the caption ``map_words`` gives from a transcript with that
  word corrected, so the fix kept its word timing through the cut;
- ``edit.frame`` on the fixed word has the very pixels (so SSIM >= 0.98) of that
  corrected-transcript edit's frame, is bit for bit the export graph's frame, and is not the
  frame the unfixed captions give;
- the ASS the export writes shows each fixed word on the frames the reference names, and never
  the words they replaced.

No stored picture: both sides are drawn by the FFmpeg under test.
Run with ``pnpm test:golden -- agent-caption-text-edit``.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from fractions import Fraction
from pathlib import Path
from typing import Any

import harness
import pytest
from caption_track_export_golden import track_items
from export_support import reference_stills, still_pixels

from s7engine import captions_ass
from s7engine.jobs import JobContext
from s7engine.methods import edit_frame, export

REFERENCE = Path(__file__).parent / "references" / "agent-caption-text-edit.json"
TRANSCRIPT = harness.REPO_ROOT / "fixtures" / "media" / "talking-head-01.transcript.json"
WIDTH, HEIGHT = 1080, 1920
MIN_SSIM = 0.98


@pytest.fixture(autouse=True)
def engine_tools(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    disk = os.statvfs(tmp_path)
    assert disk.f_bavail * disk.f_frsize > 5 * 2**30, "under 5 GB free; not rendering"
    monkeypatch.setenv("S7_FFMPEG", harness._tool("ffmpeg"))
    monkeypatch.setenv("S7_FFPROBE", harness._tool("ffprobe"))


def _edit(source: Path, reference: dict[str, Any], captions: list[dict[str, Any]]) -> dict[str, Any]:
    rate = Fraction(reference["rate"])
    items = [
        {"id": f"v{index}", "media": "cam", "start": start, "duration": duration, "in": source_in}
        for index, (start, duration, source_in) in enumerate(reference["items"])
    ]
    return {
        "version": 1,
        "fps": {"num": rate.numerator, "den": rate.denominator},
        "canvas": {"width": WIDTH, "height": HEIGHT},
        "media": [
            {
                "id": "cam",
                "kind": "video",
                "reference": str(source),
                "fingerprint": {"sha256": "0" * 64, "size": source.stat().st_size},
                "probe": {"hasVideo": True, "hasAudio": True, "durationFrames": reference["mediaFrames"]},
            }
        ],
        "tracks": [
            {"kind": "video", "id": "V1", "role": "main", "items": items},
            {
                "kind": "caption",
                "id": "C1",
                "style": "s7-neutral",
                "metadata": {"s7": {"source": "transcript"}},
                "items": [{"id": f"c{index + 1}", **caption} for index, caption in enumerate(captions)],
            },
        ],
        "markers": [],
        "metadata": {},
    }


def _transcript(rename: dict[int, str] | None = None) -> dict[str, Any]:
    stored = json.loads(TRANSCRIPT.read_text(encoding="utf-8"))
    words = [{key: word[key] for key in ("text", "startFrame", "endFrame")} for word in stored["words"]]
    for index, text in (rename or {}).items():
        words[index]["text"] = text
    return {"media": "cam", "fps": stored["fps"], "words": words}


def _from_transcript(source: Path, reference: dict[str, Any], transcript: dict[str, Any]) -> dict[str, Any]:
    """The edit captioned by Python's own ``map_words`` from ``transcript``: no fix involved."""
    plan = export.plan_segments(_edit(source, reference, []), WIDTH, HEIGHT)
    items = [{key: value for key, value in item.items() if key != "id"} for item in track_items(plan, transcript)]
    return _edit(source, reference, items)


def _still(edit: dict[str, Any], frame: int, out: Path, name: str) -> Path:
    target = out / f"{name}-{frame}.png"
    edit_frame._frame(
        {"edit": edit, "projectDir": str(out), "timelineFrame": frame, "outputPath": str(target), "maxSide": edit_frame.MAX_SIDE},
        JobContext.detached(),
    )
    return target


def _ssim(a: Path, b: Path) -> float:
    run = subprocess.run(
        [harness._tool("ffmpeg"), "-hide_banner", "-i", str(a), "-i", str(b), "-filter_complex", "[0][1]ssim", "-f", "null", "-"],
        capture_output=True, text=True, check=True,
    )
    found = re.findall(r"All:([0-9.]+|inf)", run.stderr)[-1]
    return 1.0 if found == "inf" else float(found)


def _shown(edit: dict[str, Any], frame: int) -> str:
    """The caption text the export's ASS shows on ``frame``."""
    plan = export.plan_segments(edit, WIDTH, HEIGHT)
    chunks = export.export_chunks(edit, plan, {})
    subs = captions_ass.build_ass(chunks, plan.rate, WIDTH, HEIGHT)
    at = captions_ass.frame_to_ms(frame, plan.rate)
    return " | ".join(event.plaintext for event in subs.events if event.start <= at < event.end)


def test_reference_captions_fit_the_edit() -> None:
    reference = json.loads(REFERENCE.read_text(encoding="utf-8"))
    at = 0
    for start, duration, source_in in reference["items"]:
        assert start == at and source_in + duration <= reference["mediaFrames"]
        at += duration
    for caption in reference["captions"]:
        end = caption["start"] + caption["duration"]
        assert caption["text"] == " ".join(word["text"] for word in caption["words"])
        assert all(caption["start"] <= word["start"] and word["start"] + word["duration"] <= end for word in caption["words"])
        assert end <= at


def test_agent_caption_text_edit(media, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    source = media("talking-head-01")
    reference = json.loads(REFERENCE.read_text(encoding="utf-8"))
    same, other = reference["sameCount"], reference["otherCount"]
    fixed = _edit(source, reference, reference["captions"])
    unfixed = _from_transcript(source, reference, _transcript())
    corrected = _from_transcript(source, reference, _transcript({same["wordIndex"]: same["now"]}))

    # The one-for-one fix is the corrected transcript's caption, word for word and frame for frame.
    caption = reference["captions"][same["caption"]]
    assert caption == {key: value for key, value in corrected["tracks"][1]["items"][same["caption"]].items() if key != "id"}
    word = next(entry for entry in caption["words"] if entry["text"] == same["now"])
    was = unfixed["tracks"][1]["items"][same["caption"]]
    assert [entry for entry in was["words"] if entry["start"] == word["start"]] == [{**word, "text": same["was"]}]

    # On the fixed word's frames the export shows the new word, and never the old one.
    frames = [word["start"], word["start"] + word["duration"] - 1]
    for frame in frames:
        assert same["now"] in _shown(fixed, frame).split()
        assert same["was"] not in _shown(fixed, frame).split()
        assert _shown(fixed, frame) == _shown(corrected, frame)
        assert same["was"] in _shown(unfixed, frame).split()

    # The picture: the corrected transcript's frame, the export graph's own, and not the unfixed one.
    frame = word["start"] + word["duration"] // 2
    still = _still(fixed, frame, tmp_path, "fixed")
    wanted = _still(corrected, frame, tmp_path, "corrected")
    score = _ssim(still, wanted)
    assert score >= MIN_SSIM, score
    # The unfixed frame also scores about 0.985 (one word differs), so the pixels must be equal.
    assert still_pixels(still) == still_pixels(wanted)
    assert still_pixels(still) == reference_stills(fixed, [frame], tmp_path)[frame]
    before = _still(unfixed, frame, tmp_path, "unfixed")
    assert still_pixels(still) != still_pixels(before)
    apart = _ssim(still, before)

    # Two words for three: each new word shows on its own frames, the old words nowhere in the caption.
    changed = reference["captions"][other["caption"]]
    assert [[entry["text"], entry["start"], entry["duration"]] for entry in changed["words"][:3]] == other["words"]
    for text, start, duration in other["words"]:
        for at in (start, start + duration - 1):
            assert text in _shown(fixed, at).split(), (text, at, _shown(fixed, at))
    for at in range(changed["start"], changed["start"] + changed["duration"]):
        shown = _shown(fixed, at).split()
        assert not any(old in shown for old in other["was"]), (at, shown)
    middle = other["words"][1][1] + other["words"][1][2] // 2
    assert still_pixels(_still(fixed, middle, tmp_path, "fixed")) != still_pixels(_still(unfixed, middle, tmp_path, "unfixed"))

    with capsys.disabled():
        print(
            f"\nagent-caption-text-edit: frame {frame} shows \"{_shown(fixed, frame)}\"; SSIM against the corrected"
            f" transcript's frame {score:.4f}, against the unfixed frame {apart:.4f}; bit-exact with the export graph"
        )
    for png in tmp_path.glob("*.png"):
        png.unlink()
