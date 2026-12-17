<!--
SPDX-FileCopyrightText: 2026 s7video contributors
SPDX-License-Identifier: MIT
-->

# Releasing the Mac app (signed and notarised DMG)

How to build an s7video DMG that macOS trusts: signed with the Developer ID, notarised by Apple and
stapled, so it opens with only the standard "downloaded from the internet" prompt (S7V-011). It runs
on the Mac that holds the Developer ID; CI releases come later (S7V-115).

**No secret ever passes through an agent, a chat, the repo or a log.** The certificate's private
key and the App Store Connect API key stay in the developer's login keychain. The build uses them
only by name.

## One-time set-up (the Apple Developer account holder, about 15 minutes)

You need the Apple Developer account that owns the team, and Xcode (or its Command Line Tools)
installed. **Only the team's Account Holder can create a Developer ID Application certificate.** If
that is someone else, they create it and send you the `.p12` file and its password by a private
channel (never through an agent); you double-click it to add it to your login keychain.

### 1. Put the Developer ID Application certificate in your keychain

Do one of these.

**With Xcode (easiest):**

1. Open Xcode, then **Xcode → Settings… → Accounts**.
2. Select your Apple ID, then your team, and click **Manage Certificates…**.
3. Click **+** at the bottom left and choose **Developer ID Application**.
4. Close the window. The certificate and its private key are now in your login keychain.

**Without Xcode:**

1. Open **Keychain Access** (in Applications → Utilities). Choose **Keychain Access → Certificate
   Assistant → Request a Certificate From a Certificate Authority…**, enter your email, choose
   **Saved to disk**, and save the `.certSigningRequest` file.
2. On [developer.apple.com](https://developer.apple.com/account/resources/certificates/list), go to
   **Certificates → +**, choose **Developer ID Application**, upload that file and download the
   `.cer` file.
3. Double-click the `.cer` file. Keychain Access adds it to your login keychain, next to the private
   key it made in step 1.

If you already have the certificate as a `.p12` file from another Mac (or from the Account Holder),
double-click it and enter its password; it goes into your login keychain.

**Check:** in Terminal, run

```bash
security find-identity -v -p codesigning
```

One line must read `"Developer ID Application: <your name> (<Team ID>)"`. The 10 characters in
brackets are your **Team ID**; it is not a secret.

### 2. Create an App Store Connect API key for notarisation

1. Sign in to [App Store Connect](https://appstoreconnect.apple.com) and open **Users and Access**.
2. Open the **Integrations** tab, then **App Store Connect API** → **Team Keys**. (The first time,
   click **Request Access** and accept.)
3. Click **+** (Generate API Key). Name it `s7video notarisation` and give it the **Developer**
   role. Click **Generate**.
4. Note the **Key ID** (in the table) and the **Issuer ID** (above the table).
5. Click **Download API Key**. You get `AuthKey_<Key ID>.p8`. Apple lets you download it only once.

### 3. Store the key in your keychain, once

In your own Terminal (not through an agent), run this one command, with your file path and IDs:

```bash
xcrun notarytool store-credentials s7video-notary \
  --key ~/Downloads/AuthKey_ABC123DEFG.p8 \
  --key-id ABC123DEFG \
  --issuer 01234567-89ab-cdef-0123-456789abcdef
```

It checks the key with Apple and saves it in your login keychain as the profile `s7video-notary`.
Afterwards, move the `.p8` file somewhere safe that is not synced or shared (a password manager is
best), or delete it: the keychain now holds what the build needs.

**Check:**

```bash
xcrun notarytool history --keychain-profile s7video-notary
```

It must list your past submissions (or "No submission history"), not an error.

## Build

From the repo root, on the Mac with the keychain set-up:

```bash
pnpm dist:desktop:dmg:arm64 --signed
```

Write `--signed` straight after the script name. With pnpm 12, `pnpm dist:desktop:dmg:arm64 -- --signed`
passes the `--` through, and the build stops at once with `Unexpected positional argument: "--signed"`
(nothing is built). The DMG lands in `release/`.

The build:

1. checks first that the keychain has exactly one Developer ID Application certificate (or the one
   `CSC_NAME` names) and that the `s7video-notary` profile works, and stops with plain instructions
   if not. With `APPLE_TEAM_ID=<Team ID>` it also refuses a certificate from another team;
2. signs every program and library in the app from the inside out with the hardened runtime and a
   secure timestamp (the bundled Python and FFmpeg included, found by file type, not a list);
3. notarises the app with Apple and staples it, then builds the DMG;
4. signs the DMG, notarises and staples it, and writes Apple's notarisation log next to it
   (`*.dmg.notarytool-log.json`);
5. runs `scripts/verify-mac-signing.ts` on the DMG and fails if anything is unsigned, untimestamped,
   wrongly entitled, not stapled or not accepted by Gatekeeper.

Notarisation usually takes a few minutes per upload, and there are two uploads (app and DMG).

**macOS may ask once whether `codesign` may use your key.** Enter your Mac login password and click
**Always Allow**; otherwise it asks for every file.

Options, all by name only:

| Variable                 | Use                                                            |
| ------------------------ | -------------------------------------------------------------- |
| `CSC_NAME`               | Picks one certificate when the keychain has several            |
| `APPLE_TEAM_ID`          | The build refuses a certificate from another team              |
| `APPLE_KEYCHAIN_PROFILE` | Another notarytool profile name than `s7video-notary`          |
| `CSC_NAME=-`             | Dry run: ad-hoc signing, hardened runtime, no Apple, no upload |

The dry run (`CSC_NAME=- pnpm dist:desktop:dmg:arm64 --signed`) signs the whole app exactly as a
real build would, with `-` instead of the certificate and no timestamp, and verifies it with
`--adhoc`. Use it to check new bundled code before a real build. macOS's Gatekeeper still refuses an ad-hoc
app copied with the quarantine flag (as a download would be), so the dry run proves the signing
rules and the hardened runtime, not the "downloaded from the internet" prompt. One difference: ad-hoc code has
no Team ID, so library validation would stop FFmpeg loading its own libraries ("different Team
IDs"); the dry run gives bundled programs `disable-library-validation`. A real build doesn't need
it, because the programs and their libraries share your Team ID.

## Check the result

Rerun the checks on any DMG or app at any time:

```bash
node scripts/verify-mac-signing.ts --dmg release/s7video-<version>-arm64.dmg --team-id <Team ID>
```

It mounts the DMG read-only and runs, for every Mach-O file in the app, `codesign -d` (Developer
ID authority, Team ID, hardened runtime, secure timestamp, entitlements), then
`codesign --verify --deep --strict`, `xcrun stapler validate` on the app and the DMG,
`spctl --assess --type execute` on the app and
`spctl --assess --type open --context context:primary-signature` on the DMG. Both `spctl` lines must
say `source=Notarized Developer ID`.

Entitlements it expects:

| Code                                       | Entitlements                                                                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| The app                                    | `MAC_ENTITLEMENTS` in `scripts/build-desktop-artifact.ts` (JIT, unsigned executable memory, library validation off, camera, microphone) |
| Electron helpers, resource monitor         | electron-builder's defaults, unchanged from upstream                                                                                    |
| `Resources/python` programs (`python3.12`) | `com.apple.security.cs.disable-library-validation` only                                                                                 |
| `Resources/ffmpeg` programs                | none (or library validation off, if its own libraries ever need it)                                                                     |
| Libraries in `Resources/python`, `ffmpeg`  | none                                                                                                                                    |

Then test it as a user would: send the DMG by AirDrop (or download it in a browser) to another
account or Mac, open it, drag s7video to Applications and open it. Only the "downloaded from the
internet" prompt may appear.

## If notarisation fails

The build stops and prints Apple's log, which names each rejected file and why. Common causes:
a file without the hardened runtime or a timestamp (fix the signing rule in `scripts/sign-macos.ts`),
or an expired agreement in App Store Connect (accept it on the website). The bundled Python carries
144 debug-symbol files (`*.so.dSYM`, mostly in PyObjC's `PyObjCTest`); they are signed like any
Mach-O. If Apple's log names them, trim them from the runtime build instead of signing them. Do not retry the same
upload more than twice for the same cause.

## Rotate or revoke

- **API key:** in App Store Connect → Users and Access → Integrations → Team Keys, click **Revoke**
  next to the key. Create a new one and run the `store-credentials` command again (same profile
  name overwrites it). Revoking stops new notarisations only; DMGs already notarised stay valid.
- **Remove the profile from this Mac:** open Keychain Access, search for `s7video-notary` and
  delete that item.
- **Certificate:** if its private key may have leaked, revoke it on developer.apple.com →
  Certificates (ask Apple Developer Support whether existing signed apps should stay valid), then
  create a new one as in step 1. A Developer ID certificate lasts five years; renew it the same way
  before it expires. Apps signed with a timestamp stay valid after it expires.
