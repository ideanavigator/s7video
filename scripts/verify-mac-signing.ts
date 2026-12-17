#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - A plain checker; no Effect runtime.
// Signed Mac build checks (S7V-011 AC-1 to AC-4), rerunnable on any app or DMG:
//   node scripts/verify-mac-signing.ts (--app <x.app> | --dmg <x.dmg>) [--team-id ID] [--adhoc]
// Every Mach-O in the app (found by its header, no file list) must be signed with the hardened
// runtime; signed builds also need a Developer ID authority, one Team ID and a secure timestamp
// on each. Entitlements: the main app keeps MAC_ENTITLEMENTS, bundled programs their folder's
// (BUNDLED_CODE_FOLDERS), bundled libraries none. Signed builds then need `stapler validate` and
// `spctl` "Notarized Developer ID" on the app and the DMG. `--adhoc` checks the dry run (Check 3).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { MAC_ENTITLEMENTS } from "./build-desktop-artifact.ts";
import {
  BUNDLED_CODE_FOLDERS,
  DISABLE_LIBRARY_VALIDATION,
  bundledCodeFolder,
  grantedEntitlements,
  readMachOKind,
  type MachOKind,
} from "./lib/mac-signing.ts";
import { adhocProgramEntitlements } from "./sign-macos.ts";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

export interface CodeSignature {
  readonly adhoc: boolean;
  readonly authority: string | undefined;
  readonly teamId: string | undefined;
  readonly runtime: boolean;
  readonly secureTimestamp: boolean;
}

/** Parses `codesign -d --verbose=4` (its stderr). */
export function parseCodeSignature(output: string): CodeSignature {
  const field = (name: string) =>
    new RegExp(`^${name}=(.*)$`, "mu").exec(output)?.[1]?.trim() || undefined;
  const flags = /^CodeDirectory .*flags=0x([0-9a-f]+)/mu.exec(output)?.[1];
  const teamId = field("TeamIdentifier");
  return {
    adhoc: field("Signature") === "adhoc",
    authority: field("Authority"),
    teamId: teamId === "not set" ? undefined : teamId,
    runtime: flags !== undefined && (Number.parseInt(flags, 16) & 0x10000) !== 0,
    secureTimestamp: field("Timestamp") !== undefined,
  };
}

export type FileRole =
  | { readonly kind: "main-app" }
  | { readonly kind: "bundled"; readonly folder: string; readonly machO: MachOKind }
  | { readonly kind: "other" };

/** Problems with one Mach-O's signature and entitlements; empty when it passes. */
export function checkSignedFile(input: {
  readonly path: string;
  readonly role: FileRole;
  readonly signature: CodeSignature;
  readonly entitlements: ReadonlyArray<string>;
  readonly adhoc: boolean;
  readonly teamId: string | undefined;
  readonly mainAppEntitlements: ReadonlyArray<string>;
}): string[] {
  const { path, signature } = input;
  const problems: string[] = [];
  if (!signature.runtime) problems.push(`${path}: no hardened runtime`);
  if (input.adhoc) {
    if (!signature.adhoc) problems.push(`${path}: not ad-hoc signed`);
  } else {
    if (signature.adhoc || !signature.authority?.startsWith("Developer ID Application:")) {
      problems.push(`${path}: not signed with a Developer ID Application certificate`);
    }
    if (input.teamId && signature.teamId !== input.teamId) {
      problems.push(`${path}: Team ID ${signature.teamId ?? "not set"}, expected ${input.teamId}`);
    }
    if (!signature.secureTimestamp) problems.push(`${path}: no secure timestamp`);
  }
  const same = (actual: ReadonlyArray<string>, expected: ReadonlyArray<string>) =>
    actual.length === expected.length && expected.every((key) => actual.includes(key));
  const shown = (keys: ReadonlyArray<string>) => (keys.length ? keys.join(", ") : "none");
  if (input.role.kind === "main-app" && !same(input.entitlements, input.mainAppEntitlements)) {
    problems.push(`${path}: entitlements ${shown(input.entitlements)}, expected MAC_ENTITLEMENTS`);
  }
  if (input.role.kind === "bundled") {
    const folderKeys = BUNDLED_CODE_FOLDERS[input.role.folder] ?? [];
    const expected =
      input.role.machO !== "executable"
        ? []
        : input.adhoc
          ? adhocProgramEntitlements(folderKeys)
          : folderKeys;
    // FFmpeg may need disable-library-validation for its own dylibs (AC-2); nothing else may differ.
    const allowed =
      input.role.folder === "ffmpeg" && input.role.machO === "executable"
        ? [expected, [DISABLE_LIBRARY_VALIDATION]]
        : [expected];
    if (!allowed.some((keys) => same(input.entitlements, keys))) {
      problems.push(
        `${path}: entitlements ${shown(input.entitlements)}, expected ${shown(expected)}`,
      );
    }
  }
  return problems;
}

function walkFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of NodeFS.readdirSync(root, { withFileTypes: true })) {
    const path = NodePath.join(root, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function run(command: string, args: ReadonlyArray<string>) {
  try {
    const { stdout, stderr } = await execFile(command, [...args], { maxBuffer: 64 * 1024 * 1024 });
    return { ok: true, stdout, stderr };
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string };
    return { ok: false, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

async function mapLimited<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  fn: (item: T) => Promise<R>,
) {
  const results: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index]!);
      }
    }),
  );
  return results;
}

function mainExecutable(appPath: string): string {
  const plist = NodeChildProcess.execFileSync(
    "/usr/libexec/PlistBuddy",
    ["-c", "Print :CFBundleExecutable", NodePath.join(appPath, "Contents/Info.plist")],
    { encoding: "utf8" },
  ).trim();
  return NodePath.join(appPath, "Contents/MacOS", plist);
}

// "other" is a Mach-O that is neither, such as the debug symbols in a wheel's `.dSYM` folder.
const BUNDLED_KIND_LABEL: Record<MachOKind, string> = {
  executable: "programs",
  library: "libraries",
  other: "other Mach-O (debug symbols)",
};

/** `spctl` must say the item is accepted and notarised. */
function notarisedAssessment(output: string): boolean {
  return /accepted/u.test(output) && /source=Notarized Developer ID/u.test(output);
}

export async function verifyApp(input: {
  readonly appPath: string;
  readonly adhoc: boolean;
  readonly teamId: string | undefined;
}): Promise<{ readonly problems: string[]; readonly summary: string[] }> {
  const problems: string[] = [];
  const summary: string[] = [];
  const appPath = NodePath.resolve(input.appPath);
  const deep = await run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
  if (deep.ok) summary.push(`codesign --verify --deep --strict: ${appPath}: valid on disk`);
  else problems.push(`codesign --verify --deep --strict failed:\n${deep.stderr.trim()}`);

  const main = mainExecutable(appPath);
  const mainAppEntitlements = grantedEntitlements(MAC_ENTITLEMENTS);
  const machO = walkFiles(appPath).flatMap((path) => {
    const kind = readMachOKind(path);
    return kind ? [{ path, kind }] : [];
  });
  const checked = await mapLimited(machO, 8, async ({ path, kind }) => {
    const display = await run("codesign", ["-d", "--verbose=4", path]);
    const xml = await run("codesign", ["-d", "--entitlements", "-", "--xml", path]);
    const folder = bundledCodeFolder(appPath, path);
    const role: FileRole =
      path === main
        ? { kind: "main-app" }
        : folder !== undefined
          ? { kind: "bundled", folder, machO: kind }
          : { kind: "other" };
    const signature = parseCodeSignature(display.stderr);
    const entitlements = grantedEntitlements(xml.stdout);
    const fileProblems = display.ok
      ? checkSignedFile({
          path: NodePath.relative(appPath, path),
          role,
          signature,
          entitlements,
          adhoc: input.adhoc,
          teamId: input.teamId,
          mainAppEntitlements,
        })
      : [`${NodePath.relative(appPath, path)}: not signed (${display.stderr.trim()})`];
    return { path, kind, role, signature, entitlements, fileProblems };
  });
  for (const file of checked) problems.push(...file.fileProblems);

  const teams = new Set(checked.map((file) => file.signature.teamId ?? "not set"));
  if (!input.adhoc && teams.size !== 1) {
    problems.push(`more than one Team ID in the app: ${[...teams].join(", ")}`);
  }
  const groups = new Map<string, number>();
  for (const file of checked) {
    const group =
      file.role.kind === "main-app"
        ? "main app executable"
        : file.role.kind === "bundled"
          ? `Resources/${file.role.folder} ${BUNDLED_KIND_LABEL[file.kind]}`
          : file.path.includes("/Contents/Frameworks/")
            ? "Electron frameworks and helpers"
            : `other: ${NodePath.relative(appPath, file.path)}`;
    const key = `${group} [entitlements: ${file.entitlements.join(", ") || "none"}]`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  summary.push(
    `${String(checked.length)} Mach-O files, ${input.adhoc ? "ad-hoc" : `Team ID ${[...teams].join(", ")}`}, ${String(checked.filter((file) => file.signature.runtime).length)} with the hardened runtime, ${String(checked.filter((file) => file.signature.secureTimestamp).length)} with a secure timestamp:`,
  );
  for (const [group, count] of [...groups].toSorted())
    summary.push(`  ${String(count)} × ${group}`);

  if (!input.adhoc) {
    const staple = await run("xcrun", ["stapler", "validate", appPath]);
    if (staple.ok) summary.push(`stapler validate app: ${staple.stdout.trim().split("\n").at(-1)}`);
    else problems.push(`stapler validate app failed: ${staple.stdout}${staple.stderr}`.trim());
    const spctl = await run("spctl", ["--assess", "--type", "execute", "-vv", appPath]);
    const out = `${spctl.stdout}${spctl.stderr}`.trim();
    if (spctl.ok && notarisedAssessment(out))
      summary.push(`spctl app: ${out.replaceAll("\n", "; ")}`);
    else problems.push(`spctl app: ${out}`);
  }
  return { problems, summary };
}

export async function verifyDmg(input: {
  readonly dmgPath: string;
  readonly adhoc: boolean;
  readonly teamId: string | undefined;
}): Promise<{ readonly problems: string[]; readonly summary: string[] }> {
  const problems: string[] = [];
  const summary: string[] = [];
  const dmgPath = NodePath.resolve(input.dmgPath);
  if (!input.adhoc) {
    const display = await run("codesign", ["-d", "--verbose=4", dmgPath]);
    const signature = parseCodeSignature(display.stderr);
    if (!display.ok || !signature.authority?.startsWith("Developer ID Application:")) {
      problems.push(`DMG not signed with a Developer ID Application certificate`);
    } else if (!signature.secureTimestamp) problems.push("DMG signature has no secure timestamp");
    else if (input.teamId && signature.teamId !== input.teamId) {
      problems.push(`DMG Team ID ${signature.teamId ?? "not set"}, expected ${input.teamId}`);
    } else summary.push(`DMG signed by ${signature.authority} with a secure timestamp`);
    const staple = await run("xcrun", ["stapler", "validate", dmgPath]);
    if (staple.ok) summary.push(`stapler validate DMG: ${staple.stdout.trim().split("\n").at(-1)}`);
    else problems.push(`stapler validate DMG failed: ${staple.stdout}${staple.stderr}`.trim());
    const spctl = await run("spctl", [
      "--assess",
      "--type",
      "open",
      "--context",
      "context:primary-signature",
      "-vv",
      dmgPath,
    ]);
    const out = `${spctl.stdout}${spctl.stderr}`.trim();
    if (spctl.ok && notarisedAssessment(out))
      summary.push(`spctl DMG: ${out.replaceAll("\n", "; ")}`);
    else problems.push(`spctl DMG: ${out}`);
  }
  const mountPoint = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "s7v-verify-dmg-"));
  const attach = await run("hdiutil", [
    "attach",
    "-nobrowse",
    "-readonly",
    "-noautoopen",
    "-mountpoint",
    mountPoint,
    dmgPath,
  ]);
  if (!attach.ok) {
    NodeFS.rmSync(mountPoint, { recursive: true, force: true });
    return { problems: [...problems, `hdiutil attach failed: ${attach.stderr.trim()}`], summary };
  }
  try {
    const apps = NodeFS.readdirSync(mountPoint).filter((entry) => entry.endsWith(".app"));
    if (apps.length !== 1)
      problems.push(`expected one app in the DMG, found ${apps.join(", ") || "none"}`);
    for (const app of apps) {
      const result = await verifyApp({ ...input, appPath: NodePath.join(mountPoint, app) });
      problems.push(...result.problems);
      summary.push(...result.summary);
    }
  } finally {
    await run("hdiutil", ["detach", mountPoint, "-force"]);
    NodeFS.rmSync(mountPoint, { recursive: true, force: true });
  }
  return { problems, summary };
}

async function main(args: ReadonlyArray<string>): Promise<number> {
  const valueOf = (flag: string) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const app = valueOf("--app");
  const dmg = valueOf("--dmg");
  const adhoc = args.includes("--adhoc");
  const teamId = valueOf("--team-id") ?? process.env.APPLE_TEAM_ID;
  if ((app === undefined) === (dmg === undefined)) {
    console.error(
      "usage: node scripts/verify-mac-signing.ts (--app <x.app> | --dmg <x.dmg>) [--team-id ID] [--adhoc]",
    );
    return 2;
  }
  const result = dmg
    ? await verifyDmg({ dmgPath: dmg, adhoc, teamId })
    : await verifyApp({ appPath: app!, adhoc, teamId });
  for (const line of result.summary) console.log(line);
  if (result.problems.length > 0) {
    console.error(`verify-mac-signing: ${String(result.problems.length)} problem(s):`);
    for (const problem of result.problems.slice(0, 50)) console.error(`  - ${problem}`);
    return 1;
  }
  console.log(`verify-mac-signing: OK (${adhoc ? "ad-hoc dry run" : "Developer ID, notarised"})`);
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
