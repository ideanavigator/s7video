// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off - Test harness; no Effect runtime.
// What the app tried to reach during an E2E run (S7V-019), and the hosts it must never reach.
import * as NodeFS from "node:fs";

export type NetworkSource = "browser" | "server";

/** One outbound request or connection. `url` has no query or fragment. */
export interface NetworkRequest {
  readonly source: NetworkSource;
  readonly host: string;
  readonly url?: string;
  /** The server-side process (its command line, shortened), or the browser request type. */
  readonly process?: string;
}

export interface DenyRule {
  readonly reason: string;
  /** Matches the host and every subdomain of it. */
  readonly host?: string;
  /** Matches anywhere in the URL, case-insensitively. */
  readonly urlIncludes?: string;
  readonly urlPattern?: RegExp;
}

/**
 * T3's services, analytics and Clerk (S7V-013 AC-6, S7V-015 AC-4). Analytics hosts are listed by
 * vendor even though s7video ships none: a dependency that phones home should fail the run.
 */
export const DENIED: ReadonlyArray<DenyRule> = [
  { reason: "T3 service", host: "t3.codes" },
  { reason: "T3 service", host: "pinglabs.workers.dev" },
  { reason: "T3 project URL", urlIncludes: "pingdotgg" },
  {
    reason: "T3 npm package",
    urlPattern: /^https?:\/\/registry\.npmjs\.org\/(?:t3|@t3tools(?:\/|%2f)[^/]*)(?:\/|$)/i,
  },
  { reason: "Clerk", host: "clerk.com" },
  { reason: "Clerk", host: "clerk.dev" },
  { reason: "Clerk", host: "clerk.accounts.dev" },
  { reason: "analytics", host: "posthog.com" },
  { reason: "analytics", host: "sentry.io" },
  { reason: "analytics", host: "segment.io" },
  { reason: "analytics", host: "segment.com" },
  { reason: "analytics", host: "amplitude.com" },
  { reason: "analytics", host: "mixpanel.com" },
  { reason: "analytics", host: "google-analytics.com" },
  { reason: "analytics", host: "googletagmanager.com" },
  { reason: "analytics", host: "statsig.com" },
  { reason: "analytics", host: "datadoghq.com" },
];

export interface NetworkPolicy {
  readonly deny: ReadonlyArray<DenyRule>;
  /**
   * Hosts (and their subdomains) allowed besides loopback. Leave it out to allow anything not
   * denied; give it to fail on every other host too.
   */
  readonly allow?: ReadonlyArray<string>;
}

export type Verdict =
  | { readonly kind: "loopback" }
  | { readonly kind: "allowed" }
  | { readonly kind: "denied"; readonly reason: string }
  | { readonly kind: "unlisted" };

export interface Violation {
  readonly request: NetworkRequest;
  readonly reason: string;
}

function normalizeHost(host: string): string {
  const lower = host.trim().toLowerCase().replace(/\.$/, "");
  const bracketed = /^\[(.*)\](?::\d+)?$/.exec(lower);
  if (bracketed?.[1] !== undefined) return bracketed[1];
  // host:port, but not a bare IPv6 address.
  return lower.split(":").length === 2 ? lower.replace(/:\d+$/, "") : lower;
}

function hostMatches(host: string, domain: string): boolean {
  const normalized = normalizeHost(host);
  const target = domain.toLowerCase();
  return normalized === target || normalized.endsWith(`.${target}`);
}

export function isLoopbackHost(host: string): boolean {
  const normalized = normalizeHost(host).replace(/^::ffff:/, "");
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

export function classify(request: NetworkRequest, policy: NetworkPolicy): Verdict {
  for (const rule of policy.deny) {
    const hostHit = rule.host !== undefined && hostMatches(request.host, rule.host);
    const url = request.url ?? "";
    const urlHit =
      (rule.urlIncludes !== undefined &&
        url.toLowerCase().includes(rule.urlIncludes.toLowerCase())) ||
      (rule.urlPattern !== undefined && rule.urlPattern.test(url));
    if (hostHit || urlHit) return { kind: "denied", reason: rule.reason };
  }
  if (isLoopbackHost(request.host)) return { kind: "loopback" };
  if (policy.allow === undefined) return { kind: "allowed" };
  return policy.allow.some((domain) => hostMatches(request.host, domain))
    ? { kind: "allowed" }
    : { kind: "unlisted" };
}

export function findViolations(
  requests: ReadonlyArray<NetworkRequest>,
  policy: NetworkPolicy,
): ReadonlyArray<Violation> {
  const violations: Violation[] = [];
  for (const request of requests) {
    const verdict = classify(request, policy);
    if (verdict.kind === "denied") violations.push({ request, reason: verdict.reason });
    if (verdict.kind === "unlisted") violations.push({ request, reason: "not on the allow list" });
  }
  return violations;
}

export function describeViolations(violations: ReadonlyArray<Violation>): string {
  return violations
    .map(
      ({ request, reason }) =>
        `${reason}: ${request.source} ${request.url ?? request.host}${request.process ? ` (${request.process})` : ""}`,
    )
    .join("\n");
}

export function hostOfUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function withoutQuery(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return url.split(/[?#]/, 1)[0] ?? url;
  }
}

interface HookLine {
  readonly kind: "process" | "fetch" | "http" | "dns" | "connect";
  readonly pid: number;
  readonly process: string;
  readonly url?: string;
  readonly host?: string;
  readonly address?: string | null;
}

/** Parses the lines `networkLogHook.mjs` wrote. `process` lines prove a process was recorded. */
export function parseServerLog(text: string): {
  readonly requests: ReadonlyArray<NetworkRequest>;
  readonly processes: ReadonlyArray<string>;
} {
  const requests: NetworkRequest[] = [];
  const processes: string[] = [];
  // A socket to an address a DNS lookup in the same process returned is already listed by name.
  const resolved = new Set<string>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const entry = JSON.parse(line) as HookLine;
    if (entry.kind === "process") {
      processes.push(entry.process);
      continue;
    }
    if (entry.kind === "dns" && entry.address) resolved.add(`${entry.pid} ${entry.address}`);
    if (entry.kind === "connect" && resolved.has(`${entry.pid} ${entry.host}`)) continue;
    const host = entry.url !== undefined ? hostOfUrl(entry.url) : (entry.host ?? "unknown");
    requests.push({
      source: "server",
      host,
      ...(entry.url !== undefined ? { url: entry.url } : {}),
      process: entry.process,
    });
  }
  return { requests, processes };
}

/**
 * Whether the log came from a running app server (`apps/server/src/bin.ts` with no subcommand),
 * not only from the `project add` command or the dev runner. A log without it recorded nothing.
 */
export function hasServerProcess(processes: ReadonlyArray<string>): boolean {
  return processes.some((command) => /(?:^|\/)apps\/server\/src\/bin\.ts$/.test(command.trim()));
}

/** The server log from a byte offset on, so a test sees only what happened while it ran. */
export function readServerLog(file: string, fromByte = 0) {
  if (!NodeFS.existsSync(file)) return parseServerLog("");
  const text = NodeFS.readFileSync(file).subarray(fromByte).toString("utf8");
  // The hook appends whole lines, but a line may be half written while we read.
  const complete = text.slice(0, text.lastIndexOf("\n") + 1);
  return parseServerLog(complete);
}

/** Every distinct non-loopback host, by source, for the run report. */
export function summarizeHosts(requests: ReadonlyArray<NetworkRequest>): ReadonlyArray<string> {
  const seen = new Set<string>();
  for (const request of requests) {
    if (isLoopbackHost(request.host)) continue;
    seen.add(`${request.source} ${normalizeHost(request.host)}`);
  }
  return [...seen].toSorted();
}
