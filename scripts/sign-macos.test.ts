// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off - Writes scratch entitlement files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { SignOptions } from "@electron/osx-sign";
import { describe, expect, it } from "vite-plus/test";

import {
  DISABLE_LIBRARY_VALIDATION,
  chooseNotaryCredentials,
  chooseSigningIdentity,
  grantedEntitlements,
  machOKind,
  notaryCredentialArgs,
  parseDeveloperIdIdentities,
  type MachOKind,
} from "./lib/mac-signing.ts";
import { withBundledCodeSigning } from "./sign-macos.ts";
import { checkSignedFile, parseCodeSignature } from "./verify-mac-signing.ts";

const APP = "/stage/dist/mac-arm64/s7video (Beta).app";
const KINDS: Record<string, MachOKind> = {
  [`${APP}/Contents/Resources/python/bin/python3.12`]: "executable",
  [`${APP}/Contents/Resources/python/lib/libpython3.12.dylib`]: "library",
  [`${APP}/Contents/Resources/python/lib/python3.12/site-packages/numpy/_core/_multiarray_umath.cpython-312-darwin.so`]:
    "library",
  [`${APP}/Contents/Resources/ffmpeg/bin/ffmpeg`]: "executable",
  [`${APP}/Contents/Resources/ffmpeg/lib/libavcodec.61.dylib`]: "library",
  [`${APP}/Contents/Resources/resource-monitor/t3-resource-monitor`]: "executable",
};

function wrap(options: Partial<SignOptions>, adhoc = false) {
  const entitlementsDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "sign-macos-"));
  const signOptions = withBundledCodeSigning({ app: APP, ...options } as SignOptions, {
    entitlementsDir,
    adhoc,
    readKind: (path) => KINDS[path],
  });
  const read = (path: unknown) => grantedEntitlements(NodeFS.readFileSync(String(path), "utf8"));
  return { signOptions, read, cleanup: () => NodeFS.rmSync(entitlementsDir, { recursive: true }) };
}

const UPSTREAM = {
  optionsForFile: (file: string) => ({
    entitlements: file === APP ? "/stage/entitlements.mac.plist" : "/template.plist",
    hardenedRuntime: true,
  }),
  ignore: (file: string) => file.endsWith(".kext"),
};

describe("sign-macos per-file entitlements (S7V-011)", () => {
  it("gives Python and FFmpeg their own entitlements and their libraries none", () => {
    const { signOptions, read, cleanup } = wrap(UPSTREAM);
    try {
      const options = (file: string) => signOptions.optionsForFile!(file, { platform: "darwin" });
      expect(read(options(`${APP}/Contents/Resources/python/bin/python3.12`).entitlements)).toEqual(
        [DISABLE_LIBRARY_VALIDATION],
      );
      for (const library of Object.keys(KINDS).filter((path) => KINDS[path] === "library")) {
        expect(read(options(library).entitlements)).toEqual([]);
        expect(options(library).hardenedRuntime).toBe(true);
      }
      expect(read(options(`${APP}/Contents/Resources/ffmpeg/bin/ffmpeg`).entitlements)).toEqual([]);
      // Everything outside the bundled folders keeps electron-builder's choice.
      expect(options(APP).entitlements).toBe("/stage/entitlements.mac.plist");
      expect(
        options(`${APP}/Contents/Resources/resource-monitor/t3-resource-monitor`).entitlements,
      ).toBe("/template.plist");
      expect(options(APP).timestamp).toBeUndefined();
    } finally {
      cleanup();
    }
  });

  it("signs only Mach-O in the bundled folders and keeps upstream's ignore elsewhere", () => {
    const { signOptions, cleanup } = wrap(UPSTREAM);
    try {
      const ignore = signOptions.ignore as (file: string) => boolean;
      expect(
        ignore(`${APP}/Contents/Resources/python/lib/python3.12/site-packages/x/data.npz`),
      ).toBe(true);
      expect(ignore(`${APP}/Contents/Resources/engine/assets/fonts/Inter.ttf`)).toBe(true);
      expect(ignore(`${APP}/Contents/Resources/python/bin/python3.12`)).toBe(false);
      expect(ignore(`${APP}/Contents/Resources/ffmpeg/lib/libavcodec.61.dylib`)).toBe(false);
      // Outside them, upstream behaviour is untouched: binary data files are still signed.
      expect(ignore(`${APP}/Contents/Resources/app.asar`)).toBe(false);
      expect(ignore(`${APP}/Contents/PlugIns/x.kext`)).toBe(true);
    } finally {
      cleanup();
    }
  });

  it("the ad-hoc dry run signs with - and no timestamp, everywhere", () => {
    const { signOptions, read, cleanup } = wrap(
      { ...UPSTREAM, identity: "Developer ID Application: X" },
      true,
    );
    try {
      expect(signOptions.identity).toBe("-");
      expect(signOptions.identityValidation).toBe(false);
      for (const file of [APP, ...Object.keys(KINDS)]) {
        expect(signOptions.optionsForFile!(file, { platform: "darwin" }).timestamp).toBe("none");
      }
      // Ad-hoc code has no Team ID, so FFmpeg could not load its own dylibs without this.
      const options = (file: string) => signOptions.optionsForFile!(file, { platform: "darwin" });
      expect(read(options(`${APP}/Contents/Resources/ffmpeg/bin/ffmpeg`).entitlements)).toEqual([
        DISABLE_LIBRARY_VALIDATION,
      ]);
      expect(read(options(`${APP}/Contents/Resources/python/bin/python3.12`).entitlements)).toEqual(
        [DISABLE_LIBRARY_VALIDATION],
      );
      expect(
        read(options(`${APP}/Contents/Resources/ffmpeg/lib/libavcodec.61.dylib`).entitlements),
      ).toEqual([]);
    } finally {
      cleanup();
    }
  });
});

describe("Mach-O kind", () => {
  const thin = (fileType: number) => {
    const bytes = new Uint8Array(32);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0xfeedfacf, true);
    view.setUint32(12, fileType, true);
    return bytes;
  };
  const reader = (bytes: Uint8Array) => (offset: number, length: number) =>
    bytes.subarray(offset, offset + length);

  it("reads programs, libraries and universal files, and rejects the rest", () => {
    expect(machOKind(reader(thin(2)))).toBe("executable");
    expect(machOKind(reader(thin(6)))).toBe("library");
    expect(machOKind(reader(thin(8)))).toBe("library");
    expect(machOKind(reader(thin(1)))).toBe("other");
    const fat = new Uint8Array(4096 + 32);
    const view = new DataView(fat.buffer);
    view.setUint32(0, 0xcafebabe, false);
    view.setUint32(4, 1, false);
    view.setUint32(16, 4096, false);
    fat.set(thin(2), 4096);
    expect(machOKind(reader(fat))).toBe("executable");
    // A Java class file shares the fat magic; its "count" is a class-file version.
    view.setUint32(4, 0x34, false);
    expect(machOKind(reader(fat))).toBeUndefined();
    expect(machOKind(reader(new TextEncoder().encode("#!/bin/sh\necho hi\n")))).toBeUndefined();
  });
});

const FIND_IDENTITY = `  1) ${"A".repeat(40)} "Apple Development: Jane Doe (AAAAAAAAAA)"
  2) ${"B".repeat(40)} "Developer ID Application: Jane Doe (TEAM123456)"
     2 valid identities found
`;

describe("signed-build preflight (S7V-011 Tier 2)", () => {
  it("finds the Developer ID identity and its Team ID", () => {
    expect(parseDeveloperIdIdentities(FIND_IDENTITY)).toEqual([
      {
        hash: "B".repeat(40),
        name: "Developer ID Application: Jane Doe (TEAM123456)",
        teamId: "TEAM123456",
      },
    ]);
  });

  it("missing identity stops a signed build with the certificate instruction", () => {
    const choice = chooseSigningIdentity({
      identities: parseDeveloperIdIdentities("     0 valid identities found\n"),
      cscName: undefined,
      teamId: undefined,
    });
    expect(choice.ok).toBe(false);
    expect(!choice.ok && choice.problem).toContain("Developer ID Application");
    expect(!choice.ok && choice.problem).toContain("docs/engineering/releasing-mac.md");
  });

  it("wrong team stops the build", () => {
    const identities = parseDeveloperIdIdentities(FIND_IDENTITY);
    const wrong = chooseSigningIdentity({ identities, cscName: undefined, teamId: "OTHER12345" });
    expect(!wrong.ok && wrong.problem).toContain("not APPLE_TEAM_ID=OTHER12345");
    const right = chooseSigningIdentity({ identities, cscName: undefined, teamId: "TEAM123456" });
    expect(right.ok).toBe(true);
  });

  it("CSC_NAME picks one of several identities", () => {
    const identities = [
      ...parseDeveloperIdIdentities(FIND_IDENTITY),
      {
        hash: "C".repeat(40),
        name: "Developer ID Application: Other (OTHER12345)",
        teamId: "OTHER12345",
      },
    ];
    expect(chooseSigningIdentity({ identities, cscName: undefined, teamId: undefined }).ok).toBe(
      false,
    );
    const picked = chooseSigningIdentity({ identities, cscName: "Jane Doe", teamId: undefined });
    expect(picked.ok && picked.identity.hash).toBe("B".repeat(40));
  });

  it("notarises with the keychain profile by name, never an Apple ID password", () => {
    const keychain = chooseNotaryCredentials({}, "s7video-notary");
    expect(keychain).toEqual({
      ok: true,
      credentials: { kind: "keychain-profile", profile: "s7video-notary" },
    });
    expect(keychain.ok && notaryCredentialArgs(keychain.credentials, {})).toEqual([
      "--keychain-profile",
      "s7video-notary",
    ]);
    expect(chooseNotaryCredentials({ APPLE_KEYCHAIN_PROFILE: "other" }, "s7video-notary")).toEqual({
      ok: true,
      credentials: { kind: "keychain-profile", profile: "other" },
    });
    expect(chooseNotaryCredentials({ APPLE_API_KEY_ID: "x" }, "p").ok).toBe(false);
    expect(chooseNotaryCredentials({ APPLE_ID: "a@b.c" }, "p").ok).toBe(false);
  });
});

describe("verify-mac-signing", () => {
  const SIGNED = `Executable=/x
Identifier=python3.12
CodeDirectory v=20500 size=1234 flags=0x10000(runtime) hashes=30+7 location=embedded
Authority=Developer ID Application: Jane Doe (TEAM123456)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=19 Nov 2026 at 10:00:00
TeamIdentifier=TEAM123456
`;
  const ADHOC = `Executable=/x
CodeDirectory v=20400 size=1234 flags=0x10002(adhoc,runtime) hashes=30+7 location=embedded
Signature=adhoc
TeamIdentifier=not set
`;

  it("reads the authority, Team ID, runtime flag and secure timestamp", () => {
    expect(parseCodeSignature(SIGNED)).toEqual({
      adhoc: false,
      authority: "Developer ID Application: Jane Doe (TEAM123456)",
      teamId: "TEAM123456",
      runtime: true,
      secureTimestamp: true,
    });
    expect(parseCodeSignature(ADHOC)).toMatchObject({
      adhoc: true,
      runtime: true,
      teamId: undefined,
    });
    expect(parseCodeSignature(SIGNED.replace("Timestamp=", "Signed Time=")).secureTimestamp).toBe(
      false,
    );
  });

  it("fails an un-timestamped or wrongly entitled file", () => {
    const base = {
      path: "Contents/Resources/python/bin/python3.12",
      role: { kind: "bundled", folder: "python", machO: "executable" } as const,
      adhoc: false,
      teamId: "TEAM123456",
      mainAppEntitlements: [],
    };
    expect(
      checkSignedFile({
        ...base,
        signature: parseCodeSignature(SIGNED),
        entitlements: [DISABLE_LIBRARY_VALIDATION],
      }),
    ).toEqual([]);
    expect(
      checkSignedFile({
        ...base,
        signature: parseCodeSignature(SIGNED.replace("Timestamp=", "Signed Time=")),
        entitlements: [DISABLE_LIBRARY_VALIDATION, "com.apple.security.cs.allow-jit"],
      }),
    ).toEqual([
      "Contents/Resources/python/bin/python3.12: no secure timestamp",
      "Contents/Resources/python/bin/python3.12: entitlements com.apple.security.cs.disable-library-validation, com.apple.security.cs.allow-jit, expected com.apple.security.cs.disable-library-validation",
    ]);
    expect(
      checkSignedFile({
        ...base,
        adhoc: true,
        signature: parseCodeSignature(ADHOC),
        entitlements: [DISABLE_LIBRARY_VALIDATION],
      }),
    ).toEqual([]);
  });
});
