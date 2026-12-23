# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""Golden ``caption-track-export`` (S7V-075): an edit's caption track is what the export burns in.

``talking-head-01`` cut to 21 ranges at 24000/1001, captioned from its stored transcript. "Add
captions" writes one caption item per uncut run with the words mapped through the cut (the TS
``captionItemsFor``; ``captionWordsParity.test.ts`` keeps it equal to ``map_words``). Checked:

- the ASS file the export writes with the track has the stored reference's events (unchanged since
  S7V-075, when they equalled the S7V-046 transcript fallback's);
- the player's stills (``captions.render``) use the same chunks;
- with no caption track the edit exports no captions, even with the transcript (S7V-179).

Record a new reference with ``S7VIDEO_GOLDEN_UPDATE=1`` and say why in the PR.
Run with ``pnpm test:golden -- caption-track-export``.
"""

from __future__ import annotations

import hashlib
import json
import os
from fractions import Fraction
from pathlib import Path
from typing import Any

import harness
from export_support import keep_ranges, make_edit, transcript_caption_items

from s7engine import captions_ass
from s7engine.methods import captions, export

REFERENCE = Path(__file__).parent / "references" / "caption-track-export.json"
TRANSCRIPT = harness.REPO_ROOT / "fixtures" / "media" / "talking-head-01.transcript.json"
UPDATE = os.environ.get("S7VIDEO_GOLDEN_UPDATE") == "1"
RATE = Fraction(24000, 1001)
SOURCE_FRAMES = 3356
SEGMENTS, TOTAL = 21, 1438
WIDTH, HEIGHT = 1080, 1920


def track_items(plan: export.Plan, transcript: dict[str, Any]) -> list[dict[str, Any]]:
    """The caption items "add captions" writes for the one clip, ``cam``."""
    return transcript_caption_items(plan, {"cam": transcript})


def events(chunks: list[captions_ass.Chunk]) -> list[tuple[int, int, str]]:
    subs = captions_ass.build_ass(chunks, RATE, WIDTH, HEIGHT)
    return [(event.start, event.end, event.text) for event in subs.events]


def test_caption_track_export(media) -> None:
    source = media("talking-head-01")
    stored = json.loads(TRANSCRIPT.read_text(encoding="utf-8"))
    transcript = {
        "media": "cam",
        "fps": stored["fps"],
        "words": [{key: word[key] for key in ("text", "startFrame", "endFrame")} for word in stored["words"]],
    }
    ranges = keep_ranges(SOURCE_FRAMES, SEGMENTS, TOTAL)
    plain = make_edit(source=source, ranges=ranges, fps=RATE, duration_frames=SOURCE_FRAMES)
    plan = export.plan_segments(plain, WIDTH, HEIGHT)

    # S7V-179: with no caption track there are no captions; a transcript alone never captions it.
    assert export.export_chunks(plain, plan) == []
    assert captions.chunks_of(plain) == []

    items = track_items(plan, transcript)
    assert len(items) == SEGMENTS
    tracked = make_edit(source=source, ranges=ranges, fps=RATE, duration_frames=SOURCE_FRAMES, captions=items)
    tracked["tracks"][1]["metadata"] = {"s7": {"source": "transcript"}}
    with_track = export.export_chunks(tracked, plan)
    assert len(with_track) > 40
    # The player's stills show exactly these chunks.
    assert captions.chunks_of(tracked) == with_track

    text = "\n".join(f"{start} {end} {body}" for start, end, body in events(with_track))
    observed = {
        "clip": "talking-head-01",
        "items": len(items),
        "events": len(with_track),
        "eventsSha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "first": list(events(with_track)[0]),
        "last": list(events(with_track)[-1]),
    }
    if UPDATE:
        REFERENCE.write_text(json.dumps(observed, indent=2) + "\n", encoding="utf-8")
    assert observed == json.loads(REFERENCE.read_text(encoding="utf-8"))
