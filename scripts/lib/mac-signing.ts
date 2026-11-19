// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Plain helpers for the signing hook and scripts.
// Mac signing rules for the code s7video bundles beside Electron (S7V-011): which folders hold it,
// which entitlements each Mach-O gets, and the keychain identity and notary profile checks.
import * as NodeFS from "node:fs";

export const DISABLE_LIBRARY_VALIDATION = "com.apple.security.cs.disable-library-validation";

/**
 * `Contents/Resources` folders of s7video's own code and their programs' entitlements. Every Mach-O
 * in them is signed (no file list), libraries with none. Python keeps disable-library-validation
 * only (S7V-112 Check 2); FFmpeg's dylibs carry the same Team ID, so it needs none.
 */
export const BUNDLED_CODE_FOLDERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  python: [DISABLE_LIBRARY_VALIDATION],
  ffmpeg: [],
  engine: [],
};

/** A plist that grants exactly `keys`; empty for none. */
export function entitlementsPlist(keys: ReadonlyArray<string>): string {
  const entries = keys.map((key) => `    <key>${key}</key>\n    <true/>\n`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
${entries}  </dict>
</plist>
`;
}

/** The entitlement keys an XML plist grants (`<key>` followed by `<true/>`). */
export function grantedEntitlements(plist: string): string[] {
  return [...plist.matchAll(/<key>([^<]+)<\/key>\s*<true\s*\/>/gu)].map((match) => match[1]!);
}

/** The bundled-code folder `filePath` sits in, or undefined for the rest of the app. */
export function bundledCodeFolder(appPath: string, filePath: string): string | undefined {
  const prefix = `${appPath.replace(/\/+$/u, "")}/Contents/Resources/`;
  if (!filePath.startsWith(prefix)) return undefined;
  const folder = filePath.slice(prefix.length).split("/")[0]!;
  return Object.hasOwn(BUNDLED_CODE_FOLDERS, folder) ? folder : undefined;
}

export type MachOKind = "executable" | "library" | "other";

const MH_EXECUTE = 2;
const MH_DYLIB = 6;
const MH_BUNDLE = 8;
const MH_DYLIB_STUB = 9;

function kindOfThin(header: Uint8Array): MachOKind | undefined {
  if (header.length < 16) return undefined;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== 0xfeedfacf && magic !== 0xfeedface) return undefined;
  const fileType = view.getUint32(12, true);
  if (fileType === MH_EXECUTE) return "executable";
  if (fileType === MH_DYLIB || fileType === MH_BUNDLE || fileType === MH_DYLIB_STUB) {
    return "library";
  }
  return "other";
}

/**
 * The Mach-O kind of a file, read through `read(offset, length)`; undefined when it is not Mach-O.
 * A universal file is classified by its first slice.
 */
export function machOKind(
  read: (offset: number, length: number) => Uint8Array,
): MachOKind | undefined {
  const header = read(0, 32);
  if (header.length < 8) return undefined;
  const thin = kindOfThin(header);
  if (thin) return thin;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const magic = view.getUint32(0, false);
  if (magic !== 0xcafebabe && magic !== 0xcafebabf) return undefined;
  const count = view.getUint32(4, false);
  // Java class files share 0xcafebabe; their "count" is a version number well above 16.
  if (count === 0 || count >= 16 || header.length < 32) return undefined;
  const offset =
    magic === 0xcafebabe ? view.getUint32(16, false) : Number(view.getBigUint64(16, false));
  return kindOfThin(read(offset, 16));
}

/** {@link machOKind} for a file on disk. */
export function readMachOKind(path: string): MachOKind | undefined {
  let fd: number;
  try {
    fd = NodeFS.openSync(path, "r");
  } catch {
    return undefined;
  }
  try {
    return machOKind((offset, length) => {
      const buffer = new Uint8Array(length);
      const read = NodeFS.readSync(fd, buffer, 0, length, offset);
      return buffer.subarray(0, read);
    });
  } finally {
    NodeFS.closeSync(fd);
  }
}

export interface SigningIdentity {
  /** SHA-1 of the certificate, as `security find-identity` prints it. */
  readonly hash: string;
  /** For example `Developer ID Application: Jane Doe (ABCDE12345)`. */
  readonly name: string;
  readonly teamId: string | undefined;
}

/** The valid `Developer ID Application` identities in `security find-identity -v -p codesigning`. */
export function parseDeveloperIdIdentities(output: string): SigningIdentity[] {
  const identities: SigningIdentity[] = [];
  for (const line of output.split("\n")) {
    const match = /^\s*\d+\)\s+([0-9A-F]{40})\s+"(Developer ID Application: .*)"\s*$/u.exec(line);
    if (!match) continue;
    const name = match[2]!;
    identities.push({ hash: match[1]!, name, teamId: /\(([A-Z0-9]{10})\)$/u.exec(name)?.[1] });
  }
  return identities;
}

export const RELEASING_MAC_DOC = "docs/engineering/releasing-mac.md";

export type IdentityChoice =
  | { readonly ok: true; readonly identity: SigningIdentity }
  | { readonly ok: false; readonly problem: string };

/**
 * Picks the Developer ID identity a signed build uses: the one `CSC_NAME` names, else the only one
 * in the keychain. With `teamId`, it must belong to that team. Problems are plain instructions.
 */
export function chooseSigningIdentity(input: {
  readonly identities: ReadonlyArray<SigningIdentity>;
  readonly cscName: string | undefined;
  readonly teamId: string | undefined;
}): IdentityChoice {
  const wanted = input.cscName?.trim().replace(/^Developer ID Application:\s*/u, "");
  const candidates = wanted
    ? input.identities.filter(
        (identity) => identity.hash === wanted || identity.name.includes(wanted),
      )
    : input.identities;
  if (candidates.length === 0) {
    return {
      ok: false,
      problem: wanted
        ? `No "Developer ID Application" certificate matching CSC_NAME="${wanted}" is in your keychain. Check the name with: security find-identity -v -p codesigning`
        : `No "Developer ID Application" certificate is in your login keychain. Install it once (Xcode → Settings → Accounts → Manage Certificates → + → Developer ID Application), then check with: security find-identity -v -p codesigning. Steps: ${RELEASING_MAC_DOC}`,
    };
  }
  if (candidates.length > 1) {
    return {
      ok: false,
      problem: `Your keychain has ${String(candidates.length)} "Developer ID Application" certificates (${candidates.map((identity) => identity.name).join("; ")}). Pick one with CSC_NAME="<the name in brackets, or the 40-character hash>".`,
    };
  }
  const identity = candidates[0]!;
  if (input.teamId && identity.teamId !== input.teamId) {
    return {
      ok: false,
      problem: `The Developer ID certificate "${identity.name}" belongs to team ${identity.teamId ?? "unknown"}, not APPLE_TEAM_ID=${input.teamId}. Install the right team's certificate or correct APPLE_TEAM_ID.`,
    };
  }
  return { ok: true, identity };
}

/** Where a signed build gets its notary credentials from, by name only (never the values). */
export type NotaryCredentials =
  | { readonly kind: "keychain-profile"; readonly profile: string }
  | { readonly kind: "api-key" };

/**
 * The notary credentials a signed build uses: upstream's `APPLE_API_KEY*` variables when all three
 * are set (CI, S7V-115), else the keychain profile (`APPLE_KEYCHAIN_PROFILE`, default
 * `defaultProfile`). Apple ID passwords are refused: they would sit in the environment.
 */
export function chooseNotaryCredentials(
  env: Readonly<Record<string, string | undefined>>,
  defaultProfile: string,
):
  | { readonly ok: true; readonly credentials: NotaryCredentials }
  | { readonly ok: false; readonly problem: string } {
  if (env.APPLE_ID || env.APPLE_APP_SPECIFIC_PASSWORD) {
    return {
      ok: false,
      problem: `APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD are set. Unset them and use a notarytool keychain profile instead (${RELEASING_MAC_DOC}).`,
    };
  }
  const apiKeyVariables = [env.APPLE_API_KEY, env.APPLE_API_KEY_ID, env.APPLE_API_ISSUER];
  if (apiKeyVariables.some(Boolean)) {
    if (!apiKeyVariables.every(Boolean)) {
      return {
        ok: false,
        problem:
          "Set all of APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER, or none of them.",
      };
    }
    return { ok: true, credentials: { kind: "api-key" } };
  }
  const profile = env.APPLE_KEYCHAIN_PROFILE?.trim() || defaultProfile;
  return { ok: true, credentials: { kind: "keychain-profile", profile } };
}

/** What to tell the PO when `notarytool history` cannot use the profile. */
export function missingNotaryProfileProblem(profile: string): string {
  return `The notarisation profile "${profile}" is not in your keychain, or Apple refused it. Store it once in your own Terminal: xcrun notarytool store-credentials ${profile} --key <path to AuthKey_XXXX.p8> --key-id <Key ID> --issuer <Issuer ID>. Then check with: xcrun notarytool history --keychain-profile ${profile}. Steps: ${RELEASING_MAC_DOC}`;
}

/** `notarytool` arguments that name the credentials (never their values on the command line). */
export function notaryCredentialArgs(
  credentials: NotaryCredentials,
  env: Readonly<Record<string, string | undefined>>,
): string[] {
  if (credentials.kind === "keychain-profile") {
    return [
      "--keychain-profile",
      credentials.profile,
      ...(env.APPLE_KEYCHAIN ? ["--keychain", env.APPLE_KEYCHAIN] : []),
    ];
  }
  return [
    "--key",
    env.APPLE_API_KEY ?? "",
    "--key-id",
    env.APPLE_API_KEY_ID ?? "",
    "--issuer",
    env.APPLE_API_ISSUER ?? "",
  ];
}
