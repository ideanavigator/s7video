// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import {
  classify,
  DENIED,
  findViolations,
  hasServerProcess,
  type NetworkRequest,
  parseServerLog,
  summarizeHosts,
} from "./networkLog.ts";

const browser = (url: string): NetworkRequest => ({
  source: "browser",
  host: new URL(url).host,
  url,
});

describe("network log", () => {
  it("should classify hosts against allow/deny lists", () => {
    const policy = { deny: DENIED, allow: ["registry.npmjs.org"] };
    expect(classify(browser("http://localhost:5733/api"), policy)).toEqual({ kind: "loopback" });
    expect(classify(browser("ws://127.0.0.1:13773/ws"), policy)).toEqual({ kind: "loopback" });
    expect(classify({ source: "server", host: "::1" }, policy)).toEqual({ kind: "loopback" });
    expect(classify(browser("https://app.t3.codes/e"), policy)).toEqual({
      kind: "denied",
      reason: "T3 service",
    });
    expect(classify(browser("https://eu.i.posthog.com/batch"), policy)).toEqual({
      kind: "denied",
      reason: "analytics",
    });
    expect(classify(browser("https://github.com/pingdotgg/t3code/releases"), policy)).toEqual({
      kind: "denied",
      reason: "T3 project URL",
    });
    expect(classify(browser("https://registry.npmjs.org/t3"), policy)).toEqual({
      kind: "denied",
      reason: "T3 npm package",
    });
    expect(classify(browser("https://registry.npmjs.org/@t3tools%2fshared"), policy)).toEqual({
      kind: "denied",
      reason: "T3 npm package",
    });
    expect(classify(browser("https://registry.npmjs.org/t3-utils"), policy)).toEqual({
      kind: "allowed",
    });
    expect(classify(browser("https://example.com/"), policy)).toEqual({ kind: "unlisted" });
    expect(classify(browser("https://example.com/"), { deny: DENIED })).toEqual({
      kind: "allowed",
    });
    // A look-alike domain is not a subdomain.
    expect(classify(browser("https://nott3.codes/"), { deny: DENIED })).toEqual({
      kind: "allowed",
    });
  });

  it("should read the hook's log, naming a socket by the host it looked up", () => {
    const log = [
      { pid: 1, process: "src/bin.ts", kind: "process" },
      {
        pid: 1,
        process: "src/bin.ts",
        kind: "dns",
        host: "registry.npmjs.org",
        address: "1.2.3.4",
      },
      { pid: 1, process: "src/bin.ts", kind: "connect", host: "1.2.3.4", port: 443 },
      { pid: 1, process: "src/bin.ts", kind: "connect", host: "5.6.7.8", port: 443 },
      { pid: 1, process: "src/bin.ts", kind: "fetch", url: "http://127.0.0.1:1/api" },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n");
    const { processes, requests } = parseServerLog(log);
    expect(processes).toEqual(["src/bin.ts"]);
    expect(summarizeHosts(requests)).toEqual(["server 5.6.7.8", "server registry.npmjs.org"]);
  });
});

describe("network log edge cases", () => {
  it("should fail when the app contacts a denied host", () => {
    const requests = [
      browser("http://localhost:5733/"),
      { source: "server", host: "app.t3.codes", url: "https://app.t3.codes/i/v0/e" },
    ] satisfies NetworkRequest[];
    expect(findViolations(requests, { deny: DENIED })).toEqual([
      { request: requests[1], reason: "T3 service" },
    ]);
    expect(findViolations(requests, { deny: [], allow: [] })).toEqual([
      { request: requests[1], reason: "not on the allow list" },
    ]);
  });

  it("should not count a log without the app server as a clean run", () => {
    const root = "/work/s7video";
    expect(hasServerProcess([])).toBe(false);
    expect(
      hasServerProcess([
        `${root}/scripts/dev-runner.ts dev --no-seed --home-dir /tmp/h`,
        `${root}/apps/server/src/bin.ts project add /tmp/h/projects/p --base-dir /tmp/h`,
      ]),
    ).toBe(false);
    expect(hasServerProcess([`${root}/apps/server/src/bin.ts`])).toBe(true);
  });
});
