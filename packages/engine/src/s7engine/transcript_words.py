# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""Transcript words never share a frame (S7V-119).

Every word gets at least one frame, so a word the aligner reports with no length and a word
starting in that same frame would overlap, and a caption text fix could then take or leave the
neighbour. `apart` makes a word start at or after the end of the word before it. The engine applies
it where words are made (`transcribe.words_to_frames`) and where saved words are read
(`captions_from_words.map_words`), and `packages/shared/src/captionWords.ts` keeps a port of it, so
a transcript saved before the rule reads the same way in both.
"""

from __future__ import annotations

from collections.abc import Sequence


def apart(spans: Sequence[tuple[int, int]]) -> list[tuple[int, int, list[int]]]:
    """Words as `(start, end exclusive)` frames, in order, made not to overlap.

    Returns `(start, end, indices of the input words)` in time order. A word with no frames is left
    out. Where a word starts inside the word before it:
    - it starts later than that word: the earlier word ends where it starts;
    - else (it starts in the same frame) when it ends later: it starts where the earlier word ends;
    - else it lies wholly in the earlier word's frames, and the two become one word ("a b").
    So a word keeps at least one frame, no end moves later, and a transcript without overlaps
    comes back unchanged.
    """
    out: list[tuple[int, int, list[int]]] = []
    for index in sorted(range(len(spans)), key=lambda at: spans[at][0]):
        start, end = spans[index]
        if end <= start:
            continue
        if not out or start >= out[-1][1]:
            out.append((start, end, [index]))
            continue
        last_start, last_end, members = out[-1]
        if start > last_start:
            out[-1] = (last_start, start, members)
            out.append((start, end, [index]))
        elif end > last_end:
            out.append((last_end, end, [index]))
        else:
            members.append(index)
    return out
