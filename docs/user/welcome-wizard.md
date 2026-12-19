# Set-up

s7video opens a short set-up the first time you start it. It has four steps and takes about two
minutes. Every step after the first can be skipped, and nothing leaves your Mac unless you say so.

Close set-up at any time with the close button. It won't open by itself again. To run it again, go
to **Settings**, open **Developer** at the foot of the list, turn on **Show developer settings**,
then choose **General → Run set-up again**. Your projects and libraries stay as they are.

## Welcome

The first step shows how editing works: you say what you want, the assistant makes the cut on your
timeline, and you watch the result.

**What best describes you?** is optional. Pick Editor, Marketer, Creative team or Developer, or
leave it empty. Your role decides which example requests a new video's chat shows first; for
example, Editor starts with "Remove the silences". You can change it later in
**Settings → Editing → Your role**. Picking **Developer** turns on the Developer setting once set-up
is over, which brings back the tools for working on code.

## Assistant

Choose who edits with you. Use the AI plan you already pay for:

- **Continue with ChatGPT** opens your browser to sign in to ChatGPT. Come back to s7video when
  you're done; set-up picks up where you left it.
- **Continue with Claude** opens your browser to sign in to Claude. If Claude isn't on this Mac
  yet, s7video installs it first, which takes about a minute. If your browser shows a code instead
  of returning you to s7video, paste the code into the card and select **Finish sign-in**. If
  sign-in doesn't finish, the card says so; select **Try again**. **Show details** shows what the
  sign-in printed, for troubleshooting.

An assistant that's ready shows **Ready**. **Advanced** lists command-line agents you've already set
up on this Mac, such as the Codex and Claude Code command-line tools. Most people never need it.

You can skip this step and sign in later in **Settings → Providers**.

## Library

A library holds one brand's or client's things: logos, fonts, After Effects templates and music.
Make one per client; each project links to the library it needs.

Give the library a name, then drop files on the box or click it to choose them. Each file shows as a
chip; remove one with its **×**. **Create library** makes the library and adds the files. A file
that can't be added is named in a short message; you can add it later on the **Libraries** page.

Adding files needs the desktop app. In a browser, make the library here and add its files later
from the desktop app. **Skip for now** goes on without a library.

## First video

Start your first video project from your own footage or from the sample clip:

- **Drop your footage** takes video and audio files from your Mac (desktop app only).
- **Try a sample clip** uses a short talk that comes with s7video: 2 minutes 19 seconds, 16:9. It
  is a talk by Jiaxu Zhao; the video is by Lane Rasberry, filmed by Rabbit Hole Productions, LLC,
  from Wikimedia Commons under CC BY 4.0. The project is called "Sample talk", and the clip is
  always copied into it.

Name the video and pick its library. The library you made in the last step is already picked; you
can also pick **No library** or make a new one. **See where it's saved** shows the project's folder.

**Create video project** makes the project, opens its first chat with the Editor beside it, and
brings the footage or the sample into **Media**. If the sample can't be added, a message says why
and offers **Try again**; the project stays.

The empty **Projects** page offers **Try a sample clip** too, any time you have no projects.

## Developer set-up

With the Developer setting on, or when you set up another computer, s7video shows T3 Code's own
set-up instead. It connects computers, checks coding agents and imports code projects, as below.
Close it while no import is running to go straight to the app, or open `/welcome` to run it again.

### Connect your computers

Select one or more computers to set up. If you opened T3 Code directly from a
server or the desktop app, that computer is already connected and selected.
It is identified by its name, which may differ from the device running your
browser.

You can add more computers before continuing:

- **T3 Connect** connects computers that are signed in to your account.
  [Install the CLI](./install.md#command-line) and run `t3 connect` on each
  computer you want to add, then start T3 Code or run `t3 serve` so the
  computer stays available.
- **Add a computer** connects directly to a server on your network. Start it
  with `t3 serve --host <address>`, then run `t3 pair` and paste the pairing
  link.

A computer marked **Client not supported** runs a T3 Code version that cannot
talk to this app. The message under its name says which side to update.

Saved computers and computers discovered through T3 Connect are selected by
default. Uncheck any you do not want to set up; this does not disconnect them.
Continue when your selected computers are connected. Setup checks
agents across the selected computers, then offers project import grouped by computer.

If T3 Code cannot confirm the workspace during startup, the setup flow shows
**Still connecting** instead of opening the app. Select **Reload** to try again.

If T3 Code cannot read your saved settings, it shows **Could not read settings**.
Select **Retry** after storage becomes available. Setup does not replace
unreadable settings with defaults.

### Check your agents

T3 Code checks each selected computer for Claude Code and Codex. If an agent is
not installed or signed in, select its action to open a terminal with the
correct command ready to run. Install uses the vendor's own installer, which
keeps **Update now** working in Settings. Other providers can be enabled in
Settings.

The setup terminal uses the home directory and environment configured for the
selected provider instance. Sensitive values remain redacted in Settings and
terminal metadata while the terminal process can use them.

Below the agents, **Speech model** offers the model that reads your clips for transcripts,
silence cuts and captions. Choose **Standard** (most accurate) or **Light** (smaller; recommended
on Macs with 8 GB of memory or less), then **Download**. It downloads once and stays on your Mac.
If the model is already in a Hugging Face cache on your Mac, it says **Found on this Mac, ready to
use**: press **Use** to take it without downloading. You can skip it: the Editor panel asks again when an edit needs it, and it is also in
**Settings → Providers**.

### Import your projects

T3 Code finds directories that Claude Code, Codex or Pi has used. Git repositories
are listed first, newest activity on top. When the remote is on GitHub, the
group shows the repository as `owner/name`. Clones with the same remote share
one group. Directories that are not git repositories sit under "Other folders".

The default selection includes git repositories active within the last 30 days
with at least three conversations. Use the checkboxes, or "Select all" and
"Select none", to change the selection. Linked worktrees of bare repositories
can be offered as separate projects. Other linked git worktrees, Codex scratch
directories under `Documents/Codex`, and anything under `Downloads` are not
offered.

A large or malformed history can reach the scan limit. T3 Code keeps the
projects it found and warns when projects or conversations may be missing.

Imported projects include Claude, Codex and Pi conversations active within the last
30 days. You can continue those conversations in T3 Code. Pi is off by default:
enable it in Settings, then open `/welcome` to import its sessions. Pi sessions
are read from each enabled Pi provider's session directory, which follows
`PI_CODING_AGENT_SESSION_DIR` and `PI_CODING_AGENT_DIR` in its environment. A
Pi conversation imports its active branch, the one Pi reopens.

Conversation import is best effort. T3 Code keeps the first user prompt and the
newest remaining visible user and assistant messages, with 200 messages total.
It omits tool activity and attachments. For Codex, it omits generated setup
context only when a canonical user event and a valid shared turn ID identify the
same user turn. Ambiguous legacy or response-only context stays in the imported
conversation so T3 Code does not remove user text. It reads one conversation at
a time and skips files larger than 4 GiB. It also skips a conversation when the
message text and metadata it keeps need more than 32 MiB of memory. Tool output
does not count toward that limit. It ignores malformed records and skips
unreadable or unparseable conversations.

Each import attempt reads up to 100 conversation files and 4 GiB per project,
with up to 100,000 input records. Run import again to continue a large batch.
Completed conversations are not imported again. You can continue without the
remaining history.

You can continue without configuring agents or importing projects, or return to an earlier step
using the setup progress bar. Navigation pauses while an import is running.
