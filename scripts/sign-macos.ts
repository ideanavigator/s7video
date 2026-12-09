// @effect-diagnostics nodeBuiltinImport:off - electron-builder loads this hook as a plain module.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { sign as signApplication, type SignOptions } from "@electron/osx-sign";

import {
  BUNDLED_CODE_FOLDERS,
  DISABLE_LIBRARY_VALIDATION,
  bundledCodeFolder,
  entitlementsPlist,
  readMachOKind,
  type MachOKind,
} from "./lib/mac-signing.ts";

/** Set by `build-desktop-artifact.ts` for the ad-hoc dry run (`CSC_NAME=-`, S7V-011 Check 3). */
export const ADHOC_SIGNING_ENV = "S7VIDEO_MAC_SIGN_ADHOC";

/**
 * Ad-hoc code has no Team ID, so library validation refuses a program's own ad-hoc dylibs
 * ("different Team IDs"). Under the real Developer ID they share the Team ID and need nothing.
 */
export function adhocProgramEntitlements(keys: ReadonlyArray<string>): ReadonlyArray<string> {
  return keys.includes(DISABLE_LIBRARY_VALIDATION) ? keys : [...keys, DISABLE_LIBRARY_VALIDATION];
}

/**
 * s7video's bundled code (S7V-011): inside `BUNDLED_CODE_FOLDERS`, only Mach-O files are signed,
 * programs with their folder's entitlements and libraries with none. Everything else keeps
 * electron-builder's options. The ad-hoc dry run signs with `-` and no timestamp.
 */
export function withBundledCodeSigning(
  options: SignOptions,
  input: {
    readonly entitlementsDir: string;
    readonly adhoc: boolean;
    readonly readKind?: (path: string) => MachOKind | undefined;
  },
): SignOptions {
  const readKind = input.readKind ?? readMachOKind;
  const entitlementsFor = (keys: ReadonlyArray<string>) =>
    NodePath.join(
      input.entitlementsDir,
      keys.length === 0 ? "none.plist" : `${keys.join("+")}.plist`,
    );
  const folderKeys = Object.values(BUNDLED_CODE_FOLDERS);
  for (const keys of [[], ...folderKeys, ...folderKeys.map(adhocProgramEntitlements)]) {
    NodeFS.writeFileSync(entitlementsFor(keys), entitlementsPlist(keys));
  }
  const upstreamIgnore = options.ignore;
  const upstreamOptionsForFile = options.optionsForFile;
  const adhoc = input.adhoc ? ({ timestamp: "none" } as const) : {};
  return {
    ...options,
    ...(input.adhoc ? { identity: "-", identityValidation: false } : {}),
    ignore: (file: string) => {
      if (bundledCodeFolder(options.app, file) !== undefined && readKind(file) === undefined) {
        return true;
      }
      if (upstreamIgnore === undefined) return false;
      const ignores = Array.isArray(upstreamIgnore) ? upstreamIgnore : [upstreamIgnore];
      return ignores.some((ignore) =>
        typeof ignore === "function" ? ignore(file) : new RegExp(ignore).test(file),
      );
    },
    optionsForFile: (file, context) => {
      const folder = bundledCodeFolder(options.app, file);
      if (folder === undefined) {
        return { ...upstreamOptionsForFile?.(file, context), ...adhoc };
      }
      const program = readKind(file) === "executable";
      const keys = !program
        ? []
        : input.adhoc
          ? adhocProgramEntitlements(BUNDLED_CODE_FOLDERS[folder]!)
          : BUNDLED_CODE_FOLDERS[folder]!;
      return {
        entitlements: entitlementsFor(keys),
        hardenedRuntime: true,
        additionalArguments: [],
        ...adhoc,
      };
    },
  };
}

export default async function sign(options: SignOptions): Promise<void> {
  const entitlementsDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-entitlements-"));
  try {
    await signApplication({
      ...withBundledCodeSigning(options, {
        entitlementsDir,
        adhoc: process.env[ADHOC_SIGNING_ENV] === "1",
      }),
      batchCodesignCalls: true,
    });
  } finally {
    NodeFS.rmSync(entitlementsDir, { recursive: true, force: true });
  }
}
