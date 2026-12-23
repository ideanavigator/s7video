<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# Changelog

All notable changes to s7video are listed here. The format follows
[Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). Each entry names the ticket it came
from; the per-ticket entries and how this file is compiled are in
[docs/changelog](docs/changelog/README.md).

## [Unreleased]

### Added

- Community and governance files: README, contributing guide with DCO sign-off, Code of Conduct,
  security, governance, trademark, support and privacy policies, issue and pull request templates,
  and code owners. (S7V-006)
- Written rules for agents and contributors (`AGENTS.md`), engineering standards in
  `docs/engineering/`, this per-ticket changelog, and `pnpm tickets` / `ticket:*` commands that run
  the planning repo's ticket tools. (S7V-008)
- MIT licence naming T3 Tools Inc. and the s7video contributors, a `NOTICE` file, REUSE-compliant
  copyright information for every file (`pnpm reuse:lint`), `pnpm licenses:check` against the
  licence allowlist, and T3 Code and Chromium in the in-app open-source licences list. (S7V-004)
- A free-licence (CC-BY-4.0) sample video that `pnpm media:fetch` downloads with a checksum into a
  cache outside the repo, a guard that fails `pnpm licenses:check` if media or model weights are
  committed, and engine golden tests in `pnpm test:golden`. (S7V-031)
- A built-in video helper that reads clips and grabs frames on your Mac. It starts on demand,
  restarts itself if it stops, and names any missing tool on a developer machine. (S7V-022)
- Each new project keeps one edit record (`edit.json`) shared by the assistant and the editor;
  every change can be undone and redone, and undo never touches your footage. (S7V-024)
- The assistant can see your video: Claude, Codex and other agents can read a clip's details, look
  at any frame and read the current edit, for files in your project only. Codex older than 0.159
  gets a plain message asking to update it. (S7V-023)
- Export your edit as an MP4 with captions burned in, at −14 LUFS, using your Mac's video hardware.
  It runs with progress and cancel, and lands in the project's `exports/` folder. (S7V-028)
- Transcription on your Mac, word by word with frame-accurate timings. s7video asks once before
  downloading the speech model (about 3.7 GB, or 2.3 GB for the light model), then works offline,
  and each clip is transcribed only once. Models are listed in `MODELS.md`. (S7V-026)
- Bring in footage of any size: drop or pick clips into a project, keep a copy (instant on the same
  drive) or point at the original, and see them in the new Assets tab with length, size and a
  thumbnail. Awkward files get a smooth preview copy in the background, and a moved original can be
  relinked. Video dropped into a video project's chat is imported instead of uploaded. (S7V-025)
- An Editor panel beside the chat plays your edit as it stands, skipping the parts that were cut,
  with tabs for the transcript and your project's clips and an Export button. Every chat in a project
  shows the same edit, and the Editor opens by itself when a project gets its first clip. (S7V-029)
- The Transcript tab shows every word, highlights the one being spoken, jumps the player when you
  click a word, and crosses out words the edit removed. (S7V-030)
- Exports now show captions made from your transcript, timed to your voice, with cut words left
  out. Without a transcript, the Export button asks you to transcribe the clip first, or offers to
  export without captions. (S7V-046)
- Undo from chat: say "undo that" or "redo" and the assistant steps your edit back or forward. Your
  footage is never touched. (S7V-041)
- Ask the assistant for a reel (9:16), wide (16:9), square (1:1), 4:5 or 4:3 video and it changes
  the edit's shape in one step; undo takes it back, and the player and the export both follow it.
  (S7V-061)
- Pick "Remove silences" from the chat's / menu, or ask for it, and the assistant cuts the pauses and
  tells you how much it removed. It never does this unless you ask. (S7V-048)
- Ask the assistant to remove the silences and it cuts the pauses between your sentences without
  clipping words. It leaves in pauses with laughter or music, keeps any pause you ask for, and says
  how much it removed. Undo brings the previous edit back. (S7V-027)
- The Editor panel now shows a CapCut-style timeline with video, caption, sound effect, music and
  overlay rows. It follows playback, jumps where you click, and zooms around the pointer, and it
  stays smooth with a thousand cuts. (S7V-033)
- Clips on the timeline show their sound as a waveform and their picture as a strip of frames. They
  are prepared in the background right after import, even for long recordings. (S7V-035)
- One edit can now use several clips. The player plays straight across the joins, and the export
  matches. (S7V-039)
- Each change you or the assistant make becomes a numbered version in the Editor's Versions tab.
  Name any version, watch it in the player, or make it current again without losing anything after
  it. (S7V-069)
- When a project's history grows large, s7video asks whether to keep only recent versions or remove
  all old ones, says how much space that frees, and never touches your footage. (S7V-050)
- Drag, trim, split and delete clips on the timeline, with snapping to the playhead and other
  clips. Undo and redo cover your changes and the assistant's in one history. (S7V-034)
- Select words in the transcript and delete them to cut that part of the video, or restore
  struck-through words to bring them back. The timeline and player follow, and undo works.
  (S7V-038)
- "Add captions" now adds captions to the edit: a Captions row on the timeline and captions over
  the player, exactly as they will export. They follow your cuts, and one undo removes them.
  (S7V-075)
- A timeline under the player shows every change the assistant makes. Move, trim, split and delete
  clips by hand, or cut by deleting words in the transcript; every change can be undone and becomes
  a numbered version, an edit can use several clips, and none of it needs developer tools on your
  Mac. (S7V-032)
- Drop sound effects and music into the chat and ask the assistant to use them. It places them on
  their rows at sensible levels, dips the music while you speak, and exports at a steady −14 LUFS.
  For now you hear them in the exported video; the Editor's player doesn't play them yet. (S7V-036)
- Ask the assistant about your versions by number or name, or say "make v12 current" or "go back
  to the first cut": it brings that version back as the newest one, and nothing is lost. (S7V-070)
- Ask the assistant to zoom in on a moment and the export tightens on your face there. Choose from
  four caption looks we designed, each with a preview next to Export; the look you pick shows over
  the player and in the export. For now the zoom shows only in the exported video. (S7V-037)
- Export an edit for Final Cut Pro, Premiere, DaVinci Resolve or as an EDL, with captions as a
  separate SRT or ASS file beside it. Every cut lands on the same frame, and before it exports the
  app says in plain words what won't carry over, such as volume changes and zooms. (S7V-040)
- The assistant notices captions already in your video and asks first, shows the caption looks in
  the chat, and changes colour, size and position when you describe them. The caption buttons
  above the player are gone. (S7V-099)
- Sign in with your ChatGPT account inside s7video, and the assistant edits with Codex. The app
  downloads Codex 0.170.0 into its own data folder and keeps Codex's files there too, never in
  `~/.codex`. (S7V-113)
- The Mac app carries its own video engine, so transcription, silence cuts and captions work with
  nothing else installed. It needs macOS 14 or later. (S7V-112)
- Shared builds of s7video bring their own video engine for exports and burned-in captions, built
  from published sources, so nothing else needs installing. (S7V-016)
- Comments are saved with the project and follow their moment through cuts, undo and Make main.
  Adding or resolving one never makes a new version of your edit. (S7V-081)
- s7video can render any single frame of your edit exactly as the export will show it, captions
  included. Comments will send the agent this picture of what you saw. (S7V-082)
- The agent can trim, move, split and delete clips, fix caption words, and change a clip's
  volume. A caption you had fixed stays fixed when you cut the video later. (S7V-086)
- Pause, press C, mark the frame and type what you want. Comments show as pins on the timeline
  and in a Comments tab. (S7V-083)
- Each comment appears as a tag in the chat box and goes to the agent with your next message, with
  its moment, note and a picture of what you marked. (S7V-084)
- Pick Fix comments in the / menu and the assistant makes each change, ticks the comment off with
  a short note and shows the version that fixed it. Review comments only answers them. (S7V-085)
- Review your cut in one pass: leave comments with marks on the video, send them to the assistant
  to fix or review, and see which version fixed each one. (S7V-080)
- `pnpm e2e`: end-to-end checks on the web build in a throwaway data folder with a sample project
  and free replayed turns, a network log of the browser and the server's Node processes that fails
  on T3, Clerk or analytics hosts, and dark and light screenshots at both window sizes in
  `test-results/ux/`. (S7V-019)
- Keep a library per client or brand (logos, colours, fonts, templates, music); link one to each
  project and the assistant uses it. (S7V-150)
- The sidebar shows New video project, Search, Projects, Libraries, pinned projects and chats, and
  your latest chats from every project, each in its project's own colour; every chat's header shows
  its project. (S7V-148)
- The Libraries page lists every library with its colour and the projects that use it, and shows
  its brand (logos, colours, fonts), After Effects templates and music. Drop files or a folder to
  add them, play music, copy a hex, rename, recolour or delete a library, and find a missing file.
  (S7V-151)
- A Projects page with a card per project, a page for each project with its chats, latest cut, media
  and library, and a short New video project dialog that links a library. (S7V-149)
- Clips dropped in the chat appear in Media straight away; empty screens suggest what to say; the
  speech model is asked for only when needed; small windows fold the project list away. (S7V-105)
- The caption looks the assistant shows are drawn over a moment from your own clip, each at the
  size it will really be, so Minimal shows smaller than Plain. (S7V-107)
- Search lists all your chats from every project, labelled by project, and finds chats, projects
  and media by what you type. (S7V-152)
- A four-step set-up: welcome, pick ChatGPT or Claude, an optional first library, and your first
  video from your footage or a sample clip. (S7V-147)

### Changed

- The app is called s7video and keeps its data in `~/.s7video`; name, theme, links and endpoints come
  from `s7video.config.ts`, so it installs alongside T3 Code without touching its data. (S7V-003)
- Usage data is off by default and sent only if you turn it on in the new Settings > Privacy page
  (or with `S7VIDEO_TELEMETRY_ENABLED=true`). The open-source build has no destination and offers no
  switch; upstream's `T3CODE_TELEMETRY_*` variables are ignored. (S7V-013)
- HEIC and HEIF photos are decoded by macOS in the desktop app instead of the bundled LGPL `heic-to`
  library; rotated iPhone photos show the right way up, and a plain browser asks you to convert HEIC
  to JPEG first. (S7V-014)
- No visible change: three automated checks lost while removing unused agents are restored (agent
  wake-ups, the Push and Create PR buttons after a commit, usage stats with one broken agent config).
  (S7V-017)
- Removing silences from a long recording answers at once: the clip's sound is measured once while
  its words are found, and reused every time you cut. (S7V-055)
- Undo works on any Mac: the edit's undo history is kept by s7video itself in the project, so undo
  and redo need no extra tools, and saving each step is faster. (S7V-051)
- No install prompts on a fresh Mac: s7video works without Apple's coding tools and never asks to
  install them. Coder features that need git appear only when git is installed, and new projects no
  longer record your name and computer name. (S7V-052)
- In a video project the assistant is offered only its video-editing tools, and none of the coding,
  pull-request, browser or device tools it inherited. Each reply sends about 95% less tool setup
  text. Other projects are unchanged. (S7V-072)
- Video projects open with the Editor beside the chat. Its first list shows your versions, newest
  marked Main, and you can make any older one main again. Drop a video anywhere on the Editor to
  add it. The Editor stays open after the assistant edits. (S7V-076)
- Captions in the player update faster on long videos: after a cut, the player fetches only the
  caption pictures the cut makes new and reuses the rest, instead of getting all of them again.
  (S7V-079)
- The app icon, sidebar name and welcome screen show s7video instead of T3 Code, with a placeholder
  s7video icon in the Dock, Finder and browser tab; dev and nightly builds have their own icons.
  T3 Code is still credited in About. (S7V-100)
- For developers: `docs/FORK.md` now names every upstream T3 Code file the Sprint 05 cards
  changed, including four it had missed: the video eval cases' README and three tests. (S7V-088)
- The Mac installer builds again, and the app it holds brings its own video engine, Python and
  FFmpeg, signs in to ChatGPT for Codex, and no longer opens Apple's "install developer tools"
  window. The installer is not signed yet; the signed one comes with the first shared build.
  (S7V-110)
- For developers: comment and caption tests fail fast instead of hanging, golden tests load on a
  cold cache, browser tests use their own Playwright folder (`pnpm test:browsers:install`), a fresh
  dev home starts on Replay (dev), and `docs/internals/providers.md` says how to run Codex in a dev
  home. (S7V-125)
- The Media tab lists your clips, with "Add media" as a plus button beside the tabs. Comments,
  Versions and Media show several rows at once: the timeline folds to its ruler while one of them
  is open, and an arrow beside the tabs brings the tracks back. (S7V-122)
- The Comments tab says what happened to each comment: one the assistant could not do says "Left
  open" with its reason, and you can reopen it to ask again; a cut comment you dismissed says
  "Dismissed". Cut comments' buttons name their note, and the tab says how many comments are
  waiting ("Comments · 2 waiting", or "Comments · 2" in a narrow Editor). After a click on the bar
  above the Editor, on the Editor's own tab or on the player's position slider, your keys still
  work in the Editor. (S7V-123)
- A comment tag added to the chat box goes in the order of your video, wherever you add it from.
  Tags stay lined up after you delete one, and with any prompt font, monospace too. (S7V-124)
- For developers: the comment fix eval fails a run that changes an item no comment is about or
  takes back its own fix, and counts a comment the assistant leaves open with a reason as left
  open. (S7V-126)
- Comments polish, so the review flow reads clearly before the first share: the Editor's tabs show
  several rows and Media lists your clips, comment rows say what happened in plain words, comment
  tags follow the video's order, and rare problems with long camcorder clips and caption fixes
  are gone. (S7V-121)
- Video projects look like a video editor: no branch, commit, "Open in" or terminal buttons around
  the chat, Editor and the new Notes first in the panel menu, and the coding tools one click away
  under "More tools". Code projects are unchanged. (S7V-102)
- In a video project, each turn is titled by what it changed in your video, with the length change;
  its activity counts changes, not files and commands; each edit links to the version it made; chats
  are named from your words, never a clip's file name. Settings shows Editing, Assistant, Speech
  model, Appearance and Storage, with programmer settings in a closed Developer section. (S7V-103)
- The Editor's buttons are icons with tooltips that name their version or key; the version list
  says what changed in your video and what undo took back; short sounds stay visible and clickable;
  lengths under 10 s read "0.7 s"; the version list, tabs and timeline toolbar are one Tab stop each,
  T jumps to the timeline, and focus no longer looks like a choice. (S7V-104)

### Removed

- Connecting to other computers over SSH, Tailscale or WSL; the "Create PR" action, pull-request
  status and sync; and the pull-request settings. The pull-request screens are hidden while no code
  host is set up. Local commit and push stay, and LAN pairing still works. (S7V-018)
- T3 Code's cloud features: Clerk sign-in, T3 Connect, the managed relay and tunnel, and guest share
  links. (S7V-015)
- Apps, agent providers and code-hosting integrations s7video does not use: the mobile app, the
  marketing site, the Cursor, Grok, OpenCode, Pi, Muse and fx providers, GitHub, GitLab, Bitbucket,
  Azure DevOps, Forgejo and GitCafe integrations, and the 1Password secret store. (S7V-002)

### Fixed

- The files that hold your edit and its history can change only through the Editor or the
  assistant. Saving them from the file view shows a plain message instead. (S7V-077)
- If you rearranged parts of a clip on the timeline, removing silences now keeps your order and
  gaps instead of putting the parts back in their original order. (S7V-078)
- In a new project, the assistant now places your video on the timeline itself before adding
  captions, music or sound effects, as one step you can undo. It used to stop and ask you to drag
  the video there, which the Editor can't do. (S7V-093)
- No change for users: a first message with an attachment was reported as showing its text twice,
  but the doubling came from a test script, not the app. (S7V-062)
- While you look at an older version, the timeline only lets you look: a drag, trim, split or
  delete no longer changes your main edit, and a click on the timeline takes you back to it.
  Version messages say "main", like the Versions tab. (S7V-087)
- The video in the Editor is sized to your video's shape and keeps at least 45% of the Editor's
  height, even in a small window: the tabs and the timeline give way first, and a notice you
  must read is never cut off. The speech model prompt is one line. Clicking a clip and pressing S
  splits it there, and S, Delete or Cmd+Z after clicking the timeline no longer type into the
  chat; Cmd+S in the file view saves the file. Naming a version shows Save inside its box, and
  Rename replaces the old name. A finished export, the first one too, says "Your video is ready"
  with its length, frame size and file size, with buttons to play it, show it in Finder or hide
  the row; a hidden export still plays from beside Export, and the latest export is still there
  after a reload unless it was moved or deleted. (S7V-101)
- For developers: a dev desktop app started from a linked git worktree keeps its own Electron
  profile in that worktree's dev home, so it no longer hands off to, or focuses, another
  checkout's app. The main checkout keeps its `s7video-dev` profile. (S7V-073)
- s7video no longer jumps in front of other apps by itself. It comes forward only when you click
  it, its Dock icon or a notification. (S7V-074)
- Asking to keep a pause that was already cut now gets a plain answer and a hint to undo, and a
  short pause you keep stays short (about a third of a second). (S7V-056)
- In the browser, the greyed-out Add media button and the empty Assets list and player now explain
  what to do instead: drop files into the chat, or use the desktop app for large files. (S7V-065)
- When an undo or redo makes no visible difference, such as going back past adding a clip (which
  stays in Assets), the assistant says so and tells you whether there is more to undo, instead of
  saying "Undone". (S7V-063)
- A large 4K clip now shows in Assets with its name, length and size in under two seconds; its
  preview picture follows a moment later. (S7V-064)
- The assistant makes a video only when you ask for one, and a video keeps the shape it was filmed
  in: a wide clip exports wide unless you ask for another shape. (S7V-061)
- A clip dropped into the chat that can't be added to Assets now says why, with Retry, instead of
  being attached to the message silently; a sound that can't be added stays attached, and the
  message says so. The video helper no longer writes Python bytecode into the app's folders.
  (S7V-071)
- The speech model can be downloaded from first-run setup, Settings → Providers or a prompt at the
  top of the Editor panel, which opens by itself when the assistant needs the model; before, only
  the Transcript tab asked. A copy already in a Hugging Face cache on your Mac can be used instead
  of downloading. (S7V-067)
- A chat in plan mode can look at your video but no longer imports, transcribes, cuts, exports,
  undoes or redoes, and a device allowed to edit can no longer add a file from elsewhere on your Mac
  to a project to play or download it. (S7V-066)
- No visible change: the Editor panel's video-retry tests no longer fail on a busy machine. (S7V-060)
- Chats open again with the default settings: the Git actions row no longer crashes the page looking
  for a code-hosting site to publish to, and shows no publish option while none is set up. (S7V-057)
- Undo and redo no longer take an imported clip out of Assets. Clips attached in chat keep their
  original file name, and Assets lengths read as minutes and seconds (2:19, not 2:19:20). (S7V-059)
- A second, tighter silence cut no longer fails with a duplicate id, and the agent waits for a
  first transcription to finish instead of stopping halfway, and says so if it failed or was
  stopped. (S7V-058)
- Exporting for Premiere or DaVinci Resolve (OTIO) now lists what won't show up there, such as
  zooms, volume changes, music dips and the caption look, instead of saying everything carries
  over. After a cut or an insert in an edit with music, the assistant re-fits the music dips, and
  asking it to cut less no longer undoes a later change such as a zoom. (S7V-097)
- A clip that already has captions in the picture no longer gets ours drawn over them, in the
  player, the exported video or the files for editors, unless you ask for ours. In a project that
  mixes such clips with plain ones, you can caption just the plain ones, and when you add a clip
  with its own captions to a captioned edit, the assistant says it left that clip alone. The
  "files for editors are ready" row is still there after a reload, with Show in Finder in the
  desktop app, and elsewhere names the folder the files are in and copies its location. (S7V-109)
- Building the Mac installer works again: a package the server needs was left out when unused
  providers were removed. (S7V-111)
- On a Mac without Apple's coding tools, chatting no longer opens a window asking to install
  them. (S7V-114)
- A comment picture you take out of a message stays out, even if the chat can't be read or you
  dismiss and reopen the comment before it goes. (S7V-120)
- A caption fix reads exactly as asked, even where the speech model timed two words onto one
  instant. A neighbouring word could, rarely, vanish or stay. (S7V-119)
- A comment far into a long camcorder clip gets its picture in a few seconds. The picture used to
  time out after 14 minutes into such a clip. (S7V-117)
- Muting a camcorder clip no longer shifts its picture by a frame in the export. The picture
  should not depend on whether the sound is on. (S7V-118)
- In a video project the assistant edits your video only through the editing tools, so every
  change is a version you can undo, and it says in one sentence what any other command did. It
  keeps its full power to run commands. (S7V-096)
- "Not now" on the old-versions message hides it straight away, instead of after a reload.
  (S7V-108)
- A clip dragged onto a taken spot says why it went back and what to ask the assistant instead.
  A file added while s7video was busy is tried again, and if it still can't be added, Media says
  so plainly with Try again, rather than calling a good file unreadable. (S7V-106)
- When the assistant brings in a clip you already sent in the chat, it gets that clip back without
  needing free space for a second copy, so it can place and trim it and the chat row says what
  changed. (S7V-177)
- A library's Used by list and its delete warning stay right after you link a project to it or
  unlink one, with no reload. They used to say no projects used it. (S7V-180)
- No change for users. The automatic check for smooth hand-over between clips now runs alone on a
  quiet computer and says when the computer was too busy to judge, instead of blaming a join.
  (S7V-178)
- Captions are burned in only when you ask for them. A first cut no longer shows a "No transcript"
  note over the picture, and Export starts without asking for a transcript. A project without
  captions now exports without them. When your captions can't follow a clip because it has no
  transcript, the note says so, says "Transcribe it" or "Transcribe it again", and can be closed
  with a click or Space; it stays closed until another clip joins it or you reload. (S7V-179)

### Security

- No visible change: reusing a speech model from another app's download folder now accepts only
  files inside that model's own folder, never a file a stray link points to. (S7V-068)
- If an assistant changes your edit without the app's video tools, the change is kept only if it
  is valid and adds no file from outside your project; otherwise your edit goes back to its last
  saved version and you see why. (S7V-054)

[Unreleased]: https://github.com/ideanavigator/s7video/commits/main
