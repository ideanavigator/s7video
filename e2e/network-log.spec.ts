// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - E2E spec; no Effect runtime.
// S7V-019 AC-2 (S7V-013 AC-6, S7V-015 AC-4): the app reaches no T3 service, Clerk or analytics
// host. `pnpm e2e` checks the server's log once more after it quits.
import * as NodeChildProcess from "node:child_process";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  DENIED,
  findViolations,
  hasServerProcess,
  readServerLog,
  summarizeHosts,
} from "./support/networkLog.ts";
import { expect, NetworkRecorder, openApp, sendMockedTurn, test } from "./support/test.ts";

const HOOK = NodeURL.pathToFileURL(
  NodePath.join(import.meta.dirname, "support/networkLogHook.mjs"),
);

test.describe("network log", () => {
  test("should not contact analytics or T3 hosts", async ({ app, server, network }, testInfo) => {
    await sendMockedTurn(app, "Hello from the network check");
    await app.context().close();

    // The check only counts if both recorders saw the app: its page, its socket, its server.
    const sinceLaunch = readServerLog(server.networkLog);
    expect(hasServerProcess(sinceLaunch.processes)).toBe(true);
    const kinds = network.browser.map((request) => request.process);
    expect(kinds).toContain("document");
    expect(kinds).toContain("websocket");
    network.expectClean({ deny: DENIED, allow: [] }, network.browser);
    network.expectClean({ deny: DENIED }, sinceLaunch.requests);
    await testInfo.attach("hosts.txt", {
      body: summarizeHosts([...network.browser, ...sinceLaunch.requests]).join("\n"),
    });
  });

  test("should fail when the app contacts a denied host", async ({ browser, server }, testInfo) => {
    // Browser side: the request is answered locally, so nothing leaves this computer.
    const recorder = new NetworkRecorder(testInfo.outputPath("unused.jsonl"));
    const { context, page } = await openApp(browser, { server, network: recorder });
    await context.route("https://app.t3.codes/**", (route) =>
      route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } }),
    );
    await page.evaluate(() => fetch("https://app.t3.codes/e", { method: "POST" }));
    await context.close();
    expect(findViolations(recorder.browser, { deny: DENIED })).toEqual([
      expect.objectContaining({ reason: "T3 service" }),
    ]);

    // Server side: a Node process with the hook sends `Host: app.t3.codes` and a pingdotgg path
    // to a local server.
    const local = NodeHttp.createServer((_request, response) => response.end("ok"));
    await new Promise<void>((listening) => local.listen(0, "127.0.0.1", listening));
    const { port } = local.address() as { port: number };
    const log = testInfo.outputPath("self-test.jsonl");
    const child = NodeChildProcess.spawn(
      process.execPath,
      [
        `--import=${HOOK.href}`,
        "--input-type=module",
        "-e",
        `import * as Http from "node:http";
         await new Promise((done) => Http.get({ host: "127.0.0.1", port: ${port}, headers: { host: "app.t3.codes" } }, (r) => r.resume().on("end", done)));
         await (await fetch("http://127.0.0.1:${port}/pingdotgg/t3code/releases")).text();`,
      ],
      { env: { ...process.env, S7VIDEO_E2E_NETWORK_LOG: log }, stdio: "inherit" },
    );
    const code = await new Promise<number | null>((exited) => child.on("exit", exited));
    local.close();
    expect(code).toBe(0);
    const reasons = findViolations(readServerLog(log).requests, { deny: DENIED }).map(
      (violation) => violation.reason,
    );
    expect(reasons).toEqual(["T3 service", "T3 project URL"]);
  });
});
