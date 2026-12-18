// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off globalFetch:off - Test harness; no Effect runtime.
// Video-project states for Editor specs (S7V-108): the synthetic project made into a video project,
// and the server's own RPCs sent over the signed-in page's socket, so no model turn builds a state.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import { assertInside, assertThrowawayHome } from "./homeGuard.ts";
import { E2E_ENV } from "./paths.ts";
import type { E2eServer } from "./test.ts";

/** How long one request may wait for its reply before the run stops with its name. */
const RPC_REPLY_MS = 30_000;

/**
 * Writes the two files that make the run's synthetic project a video project (`edit.json` and a
 * `project.json` in the edit-project format), with an empty 9:16 edit. Use it on a fresh home
 * (`useFreshHome`): the shared server's project stays a code project for the other specs.
 */
export function makeVideoProject(server: E2eServer): void {
  if (server.home === process.env[E2E_ENV.home]) {
    throw new Error(
      "makeVideoProject needs useFreshHome(): the shared server's project is shared.",
    );
  }
  assertThrowawayHome(server.home, { userHome: NodeOS.homedir(), tempRoot: NodeOS.tmpdir() });
  assertInside(server.project, server.home);
  const write = (name: string, value: unknown) =>
    NodeFS.writeFileSync(
      NodePath.join(server.project, name),
      `${JSON.stringify(value, null, 2)}\n`,
    );
  write("project.json", { format: "edit-project", version: 1, revision: 0 });
  write("edit.json", {
    version: 1,
    fps: { num: 30, den: 1 },
    canvas: { width: 1080, height: 1920 },
    media: [],
    tracks: [],
    markers: [],
    metadata: {},
  });
}

/** The id of the run's only project, from the shell snapshot the web app loads. */
export async function projectIdOf(page: Page): Promise<string> {
  return page.evaluate(async () => {
    // The orchestration protocol header the web app sends (ORCHESTRATION_PROTOCOL_HEADER).
    const response = await fetch("/api/orchestration/shell", {
      credentials: "include",
      headers: { "x-t3-orchestration-protocol": "2" },
    });
    if (!response.ok) throw new Error(`shell snapshot: ${response.status}`);
    const shell = (await response.json()) as { projects: ReadonlyArray<{ id: string }> };
    const [project] = shell.projects;
    if (project === undefined) throw new Error("The E2E home has no project.");
    return project.id;
  });
}

export interface RpcCall {
  readonly tag: string;
  readonly payload: unknown;
}

/**
 * Sends requests one after another on a new socket to the server (signed in by the page's
 * cookie), and returns each success value. A failure, a closed socket or a reply that does not
 * come stops the run with the request's name.
 */
export async function callRpcs(
  page: Page,
  calls: ReadonlyArray<RpcCall>,
): Promise<ReadonlyArray<unknown>> {
  return page.evaluate(
    async ({ requests, replyMs }) => {
      // The orchestration protocol query the web app sends (ORCHESTRATION_PROTOCOL_QUERY_PARAM).
      const url = new URL("/ws", location.origin.replace(/^http/, "ws"));
      url.searchParams.set("orchestrationProtocol", "2");
      const socket = new WebSocket(url);
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener("open", () => resolve(), { once: true });
        socket.addEventListener("error", () => reject(new Error("socket did not open")), {
          once: true,
        });
      });
      const send = (id: string, request: { tag: string; payload: unknown }) =>
        new Promise<unknown>((resolve, reject) => {
          const settle = (finish: () => void) => {
            window.clearTimeout(timer);
            socket.removeEventListener("message", onMessage);
            socket.removeEventListener("close", onClose);
            socket.removeEventListener("error", onClose);
            finish();
          };
          const fail = (why: string) => settle(() => reject(new Error(`${request.tag}: ${why}`)));
          const onClose = () => fail("the socket closed before the reply");
          const onMessage = (event: MessageEvent) => {
            const messages = ([] as unknown[]).concat(JSON.parse(String(event.data)));
            for (const message of messages as Array<Record<string, unknown>>) {
              if (message._tag === "Defect") return fail(JSON.stringify(message.defect));
              if (message._tag !== "Exit" || message.requestId !== id) continue;
              const exit = message.exit as { _tag: string; value?: unknown; cause?: unknown };
              if (exit._tag === "Success") return settle(() => resolve(exit.value));
              return fail(`failed: ${JSON.stringify(exit.cause)}`);
            }
          };
          const timer = window.setTimeout(() => fail(`no reply in ${replyMs} ms`), replyMs);
          socket.addEventListener("message", onMessage);
          socket.addEventListener("close", onClose);
          socket.addEventListener("error", onClose);
          socket.send(
            JSON.stringify({
              _tag: "Request",
              id,
              tag: request.tag,
              payload: request.payload,
              headers: [],
            }),
          );
        });
      const values: unknown[] = [];
      try {
        for (const [index, request] of requests.entries()) {
          values.push(await send(String(index + 1), request));
        }
      } finally {
        socket.close();
      }
      return values;
    },
    { requests: calls, replyMs: RPC_REPLY_MS },
  );
}

/**
 * Saves `count` Editor versions, one marker change each, as the timeline would. Returns the
 * last snapshot's revision.
 */
export async function makeVersions(page: Page, projectId: string, count: number): Promise<number> {
  const [first] = (await callRpcs(page, [{ tag: "edit.get", payload: { projectId } }])) as Array<{
    revision: number;
  }>;
  let revision = first!.revision;
  const calls: RpcCall[] = [];
  for (let index = 0; index < count; index++) {
    calls.push({
      tag: "edit.apply",
      payload: {
        projectId,
        baseRevision: revision + index,
        origin: "timeline",
        ops: [
          {
            _tag: "setMarkers",
            markers: [{ id: "m1", start: index, duration: 1, label: `Marker ${index}` }],
          },
        ],
      },
    });
  }
  const results = (await callRpcs(page, calls)) as Array<{ revision: number }>;
  revision = results.at(-1)?.revision ?? revision;
  return revision;
}
