# SPDX-FileCopyrightText: 2026 s7video contributors
# SPDX-License-Identifier: MIT
"""`captions.render`: the edit's caption chunks as transparent PNG stills, for the player (S7V-075).

The chunks are the export's own (`export.export_chunks`): the caption items, or with none, the
clips' transcripts, exactly as the export burns them in, in the edit's look (S7V-037). Each still
is one of the export's ASS events (`captions_ass.cues`: a chunk, or for a look that lights the
word being said, one word state), drawn by the same ASS builder and libass onto a transparent
canvas of the edit's size, so the player shows what the export shows.

Stills are cached in ``cacheDir/<look>/<cue>.png``. ``look`` hashes everything the pixels depend
on besides the cue: canvas size, the look's style file, the track's ``custom`` (S7V-099), the
bundled fonts and `RENDER_VERSION`;
``cue`` hashes the text and the lit word. Timing never changes a still, so a cut or trim draws only
the cues it makes new. All missing cues are drawn in one FFmpeg run, retimed to one per second.

`captions.preview` draws a look's sample caption with the same builder, cut to the caption band,
for the looks the agent shows in the chat (S7V-099): over a frame of the user's clip when the
server passes one (``background``, S7V-107), else on a flat synthetic frame. Every look is cut at
the same width, so a smaller look shows smaller. It is cached in ``cacheDir/previews/<look>/``,
named by the frame it is drawn over, out of the stills' pruning: a chat message shows it for good.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import shutil
import tempfile
import time
from fractions import Fraction
from pathlib import Path
from typing import Any

from .. import captions_ass, timebase
from ..edit_schema import validate_edit_document
from ..ffmpeg import QUICK_TOOL_TIMEOUT, run_tool
from ..jobs import JobContext
from ..rpc import FILE_NOT_FOUND, INVALID_PARAMS, OUTPUT_ERROR, Method, RpcError
from . import export
from ._media import PATH_SCHEMA

#: Bump when the drawing changes in a way the hashed inputs don't show: the ASS builder's code,
#: the FFmpeg arguments below. Style files and fonts are hashed, so editing them needs no bump.
#: 2: looks other than s7-neutral, one still per word state, and straight alpha from a matte (S7V-037).
RENDER_VERSION = 2
#: Looks kept per project (one per canvas size and style); the oldest are removed.
KEEP_LOOKS = 4
#: Stills kept per look, newest used first: thousands of chunks, a few dozen MB.
KEEP_STILLS = 4000
#: A temp folder this old was left by a killed engine.
STALE_TEMP_SECONDS = 3600
#: FFmpeg's time per still on an M4 Max is ~4 ms; this leaves room for an 8 GB M1 Air.
SECONDS_PER_STILL = 0.1
#: The previews' sample caption: three short words fit one line in every look and shape.
PREVIEW_WORDS = ("Say", "it", "loud")
#: The word a highlighting look lights in its preview.
PREVIEW_LIT = 1
#: A flat slate frame: the white text, its shadow and the dark box all read on it.
PREVIEW_BACKGROUND = "0x5B6270"
PREVIEW_WIDTH = 240
#: Bump when a preview's drawing changes in a way its name doesn't show.
#: 2: one strip size for every look, and the frame fitted to the canvas (S7V-107).
PREVIEW_VERSION = 3
#: The previews' own folder in the cache, never pruned with the stills' looks (S7V-099).
PREVIEWS_DIR = "previews"


def timeline_end(edit: dict[str, Any]) -> int:
    """The last frame the export plays: the end of the first video track's last item."""
    video = next((track for track in edit["tracks"] if track["kind"] == "video"), None)
    return max((item["start"] + item["duration"] for item in (video or {}).get("items", [])), default=0)


def chunks_of(edit: dict[str, Any], transcripts: list[dict[str, Any]] | None = None) -> list[captions_ass.Chunk]:
    """The chunks the export burns in: the caption items, or with none, the transcripts'."""
    rate = timebase.from_rational(edit["fps"])
    try:
        plan = export.plan_segments(edit, int(edit["canvas"]["width"]), int(edit["canvas"]["height"]))
    except RpcError:
        # An edit the export cannot draw yet still previews its caption items.
        if not export.has_caption_items(edit):
            return []
        style = export.caption_style(edit)
        return captions_ass.caption_chunks(export.caption_items(edit), rate, timeline_end(edit), style)
    return export.export_chunks(edit, plan, {"transcripts": transcripts or []})


def _digest(*parts: bytes) -> str:
    hasher = hashlib.sha256()
    for part in parts:
        hasher.update(len(part).to_bytes(8, "big"))
        hasher.update(part)
    return hasher.hexdigest()


def look_key(
    width: int, height: int, style_id: str = captions_ass.DEFAULT_STYLE, custom: dict[str, Any] | None = None
) -> str:
    """Everything a still's pixels depend on besides its cue. Without ``custom`` the key is the one
    it was before S7V-099, so cached stills stay valid."""
    style = (captions_ass.STYLES_DIR / f"{style_id}.json").read_bytes()
    fonts = [
        font.name.encode() + font.read_bytes()
        for font in sorted(captions_ass.FONTS_DIR.iterdir())
        if font.suffix.lower() in (".ttf", ".otf")
    ]
    fields: dict[str, Any] = {"render": RENDER_VERSION, "width": width, "height": height, "style": style_id}
    if custom:
        fields["custom"] = custom
    header = json.dumps(fields, sort_keys=bool(custom)).encode()
    return _digest(header, style, *fonts)[:32]


def _still_name(cue: captions_ass.Cue) -> str:
    """The cue's words and lit word: everything but the timing, which never changes a still."""
    key = json.dumps({"words": cue.words, "lit": cue.lit}, ensure_ascii=False).encode("utf-8")
    return f"{_digest(key)[:32]}.png"


def _render(params: dict[str, Any], job: JobContext) -> dict[str, Any]:
    edit = params["edit"]
    issues = validate_edit_document(edit)
    if issues:
        raise RpcError(INVALID_PARAMS, f"the edit is not valid: {issues[0].explanation}")
    cache_dir = Path(params["cacheDir"])
    if not cache_dir.is_absolute():
        raise RpcError(INVALID_PARAMS, "invalid params at cacheDir: must be absolute")
    width, height = int(edit["canvas"]["width"]), int(edit["canvas"]["height"])
    style_id = export.caption_style(edit)
    custom = export.caption_custom(edit)
    cues = captions_ass.cues(chunks_of(edit, params.get("transcripts")), style_id)
    look = look_key(width, height, style_id, custom)
    folder = cache_dir / look
    # One still per distinct cue; retimed, a cue keeps only what it draws.
    shapes = {_still_name(cue): captions_ass.Cue(cue.words, 0, 1, cue.lit) for cue in cues}
    missing = [name for name in shapes if not (folder / name).is_file()]
    if missing:
        export._require(export.capabilities(job).libass, "libass", "to draw captions")
        try:
            folder.mkdir(parents=True, exist_ok=True)
        except OSError:
            raise RpcError(OUTPUT_ERROR, "the captions folder cannot be created") from None
        _draw([(name, shapes[name]) for name in missing], style_id, custom, width, height, cache_dir, folder, job)
    now = time.time()
    for name in shapes:
        # Marks the still as used, so pruning keeps it.
        os.utime(folder / name, (now, now))
    _prune(cache_dir, look)
    return {
        "width": width,
        "height": height,
        "folder": look,
        "drawn": len(missing),
        "chunks": [{"start": cue.start, "end": cue.end, "png": _still_name(cue)} for cue in cues],
    }


def _draw(
    stills: list[tuple[str, captions_ass.Cue]],
    style_id: str,
    custom: dict[str, Any] | None,
    width: int,
    height: int,
    cache_dir: Path,
    folder: Path,
    job: JobContext,
) -> None:
    # Inside the cache, so finished stills move into place on the same volume; removed on any exit.
    try:
        workdir = Path(tempfile.mkdtemp(prefix=".tmp-", dir=cache_dir))
    except OSError:
        raise RpcError(OUTPUT_ERROR, "the captions folder cannot be written") from None
    try:
        timed = [captions_ass.Cue(cue.words, number, number + 1, cue.lit) for number, (_, cue) in enumerate(stills)]
        captions_ass.write_cues(workdir / "captions.ass", timed, Fraction(1), width, height, style_id, custom)
        captions_ass.link_fonts(workdir / "fonts")
        run_tool(
            "ffmpeg",
            [
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-filter_complex",
                _matte_graph(width, height, len(stills)),
                "-start_number",
                "0",
                "-f",
                "image2",
                "-y",
                "still-%05d.png",
            ],
            job,
            timeout=max(QUICK_TOOL_TIMEOUT, SECONDS_PER_STILL * len(stills)),
            cwd=str(workdir),
        )
        for number, (name, _) in enumerate(stills):
            still = workdir / f"still-{number:05d}.png"
            if not still.exists():
                raise RpcError(OUTPUT_ERROR, "ffmpeg did not draw every caption")
            os.replace(still, folder / name)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def _matte_graph(width: int, height: int, count: int) -> str:
    """The stills as straight-alpha RGBA: libass draws each over black and over white, as the
    export draws it over the video, and the two give alpha and colour exactly (255·α = 255 − (W −
    B), c = 255·B / 255·α). Composited over any frame, a still is then what libass blends there.

    Not the ``subtitles`` filter's ``alpha=1``: it blends alpha as one more colour channel, so a
    still holds premultiplied colour with straight alpha, and a semi-transparent colour's opacity
    twice (S7V-037: a 72 % box came out at 52 %, lighter in the player than in the export).
    """
    # Relative names, as the export: a temp path could hold filter syntax.
    drawn = f"s={width}x{height}:r=1:d={count},format=rgb24,subtitles=filename=captions.ass:fontsdir=fonts,format=gbrp"
    return (
        f"color=c=black:{drawn},split[over_black][colour_in];"
        f"color=c=white:{drawn}[over_white];"
        "[over_white][over_black]blend=all_mode=difference,negate,split[alpha_planes][alpha_divisor];"
        "[colour_in][alpha_divisor]blend=all_mode=divide[colour];"
        "[alpha_planes]extractplanes=g[alpha];"
        "[colour][alpha]alphamerge,format=rgba"
    )


def preview_band(width: int, height: int, style_id: str) -> tuple[int, int, int, int]:
    """What a preview shows, as (left, top, right, bottom): the sample line and its edges. Its size
    comes from the largest font among the looks, so every look's strip is the same size and a
    smaller look shows smaller (S7V-107), and every canvas shape gives the same text size."""
    layout = captions_ass.layout_for(width, height, captions_ass.load_style(style_id))
    largest = max(captions_ass.layout_for(width, height, captions_ass.load_style(look)).font_size for look in captions_ass.presets())
    bottom = min(height, height - layout.margin_bottom + math.ceil(layout.edge + layout.shadow) + layout.font_size // 2)
    bottom -= bottom % 2
    # Even sizes, made once, so every look's strip is the same size on every canvas.
    tall = round(2.2 * largest)
    top = max(0, bottom - (tall - tall % 2))
    span = min(width, 10 * largest)
    span -= span % 2
    middle = (layout.margin_left + width - layout.margin_right) // 2
    left = min(max(0, middle - span // 2), width - span)
    left -= left % 2
    return (left, top, left + span, bottom)


def preview_cue(style_id: str) -> captions_ass.Cue:
    lit = PREVIEW_LIT if "highlight" in captions_ass.load_style(style_id) else None
    return captions_ass.Cue(PREVIEW_WORDS, 0, 1, lit)


def _preview(params: dict[str, Any], job: JobContext) -> dict[str, Any]:
    style_id = export._checked_style(params["preset"])
    width, height = int(params["width"]), int(params["height"])
    if width % 2 or height % 2:
        raise RpcError(INVALID_PARAMS, "invalid params at width: width and height must be even")
    cache_dir = Path(params["cacheDir"])
    if not cache_dir.is_absolute():
        raise RpcError(INVALID_PARAMS, "invalid params at cacheDir: must be absolute")
    background = _background(params.get("background"))
    look = look_key(width, height, style_id)
    folder = cache_dir / PREVIEWS_DIR / look
    sample = json.dumps([PREVIEW_WORDS, background or PREVIEW_BACKGROUND, PREVIEW_WIDTH, PREVIEW_VERSION]).encode()
    name = f"preview-{_digest(sample)[:16]}.png"
    if not (folder / name).is_file():
        export._require(export.capabilities(job).libass, "libass", "to draw captions")
        try:
            folder.mkdir(parents=True, exist_ok=True)
            workdir = Path(tempfile.mkdtemp(prefix=".tmp-", dir=cache_dir))
        except OSError:
            raise RpcError(OUTPUT_ERROR, "the captions folder cannot be written") from None
        try:
            captions_ass.write_cues(workdir / "preview.ass", [preview_cue(style_id)], Fraction(1), width, height, style_id)
            captions_ass.link_fonts(workdir / "fonts")
            left, top, right, bottom = preview_band(width, height, style_id)
            run_tool(
                "ffmpeg",
                [
                    "-nostdin",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    *(
                        # One file, never a numbered sequence: the project folder's name may hold a %.
                        ["-f", "image2", "-pattern_type", "none", "-i", background["path"]]
                        if background is not None
                        else ["-f", "lavfi", "-i", f"color=c={PREVIEW_BACKGROUND}:s={width}x{height}:r=1:d=1"]
                    ),
                    "-vf",
                    # As the export burns captions: onto 4:2:0 frames at the canvas size, then cut
                    # and shrunk for the strip. The frame is the canvas already, or is fitted as
                    # the export fits a clip.
                    f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},setsar=1,"
                    "format=yuv420p,"
                    f"subtitles=filename=preview.ass:fontsdir=fonts,crop={right - left}:{bottom - top}:{left}:{top},"
                    f"scale={PREVIEW_WIDTH}:-2:flags=area,format=rgb24",
                    "-frames:v",
                    "1",
                    "-f",
                    "image2",
                    "-update",
                    "1",
                    "-y",
                    "preview.png",
                ],
                job,
                timeout=QUICK_TOOL_TIMEOUT,
                cwd=str(workdir),
            )
            if not (workdir / "preview.png").exists():
                raise RpcError(OUTPUT_ERROR, "ffmpeg did not draw the preview")
            os.replace(workdir / "preview.png", folder / name)
        finally:
            shutil.rmtree(workdir, ignore_errors=True)
    return {"folder": look, "png": name}


def _background(path: Any) -> dict[str, Any] | None:
    """The frame a preview is drawn over, named by what its pixels depend on: a new picture at the
    same path gives a new preview."""
    if path is None:
        return None
    picture = Path(path)
    if not picture.is_absolute():
        raise RpcError(INVALID_PARAMS, "invalid params at background: must be absolute")
    try:
        stat = picture.stat()
    except OSError:
        raise RpcError(FILE_NOT_FOUND, "the preview's frame was not found") from None
    return {"path": str(picture), "size": stat.st_size, "mtime": stat.st_mtime_ns}


def _prune(cache_dir: Path, current: str) -> None:
    """Keeps the newest looks and stills; sweeps temp folders a killed engine left. Never fails."""
    try:
        entries = list(cache_dir.iterdir())
        now = time.time()
        for entry in entries:
            if entry.name.startswith(".tmp-") and now - entry.stat().st_mtime > STALE_TEMP_SECONDS:
                shutil.rmtree(entry, ignore_errors=True)
        looks = sorted(
            (entry for entry in entries if entry.is_dir() and not entry.name.startswith(".") and entry.name != PREVIEWS_DIR),
            key=lambda entry: (entry.name == current, entry.stat().st_mtime),
            reverse=True,
        )
        for old in looks[KEEP_LOOKS:]:
            shutil.rmtree(old, ignore_errors=True)
        stills = sorted((cache_dir / current).glob("*.png"), key=lambda still: still.stat().st_mtime, reverse=True)
        for old in stills[KEEP_STILLS:]:
            old.unlink(missing_ok=True)
    except OSError:
        pass


_TRANSCRIPT_SCHEMA = {
    "type": "array",
    "items": {
        "type": "object",
        "required": ["media", "fps", "words"],
        "properties": {
            "media": {"type": "string"},
            "fps": {"type": "object"},
            "words": {"type": "array"},
        },
    },
}

METHOD = Method(
    "captions.render",
    _render,
    {
        "type": "object",
        "additionalProperties": False,
        "required": ["edit", "cacheDir"],
        "properties": {
            "edit": {"type": "object"},
            "cacheDir": PATH_SCHEMA,
            # The clips' cached transcripts, used only when the edit has no caption items, as export.
            "transcripts": _TRANSCRIPT_SCHEMA,
        },
    },
)

PREVIEW_METHOD = Method(
    "captions.preview",
    _preview,
    {
        "type": "object",
        "additionalProperties": False,
        "required": ["preset", "width", "height", "cacheDir"],
        "properties": {
            "preset": {"type": "string"},
            "width": {"type": "integer", "minimum": 16, "maximum": 8192},
            "height": {"type": "integer", "minimum": 16, "maximum": 8192},
            "cacheDir": PATH_SCHEMA,
            #: A frame of the user's clip to draw the sample over (S7V-107); flat slate without one.
            "background": PATH_SCHEMA,
        },
    },
)
