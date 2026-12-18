// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// @effect-diagnostics nodeBuiltinImport:off preferSchemaOverJson:off globalFetch:off - Test harness; no Effect runtime.
// Video-project states for Editor specs (S7V-108): the synthetic project made into a video project,
// and the server's own RPCs sent over the signed-in page's socket, so no model turn builds a state.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Page } from "playwright/test";

import type { E2eServer } from "./test.ts";

/**
 * Writes the two files that make the run's synthetic project a video project (`edit.json` and a
 * `project.json` in the edit-project format), with an empty 9:16 edit. Use it on a fresh home
 * (`useFreshHome`): the shared server's project stays a code project for the other specs.
 */
export function makeVideoProject(server: E2eServer): void {
  const project = NodeFS.realpathSync(server.project);
  if (!project.startsWith(`${NodeFS.realpathSync(server.home)}${NodePath.sep}`)) {
    throw new Error(`The E2E project must be inside the throwaway home: ${project}`);
  }
  const write = (name: string, value: unknown) =>
    NodeFS.writeFileSync(NodePath.join(project, name), `${JSON.stringify(value, null, 2)}\n`);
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
 * cookie), and returns each success value. A failure stops the run with its encoded cause.
 */
export async function callRpcs(
  page: Page,
  calls: ReadonlyArray<RpcCall>,
): Promise<ReadonlyArray<unknown>> {
  return page.evaluate(async (requests) => {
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
    const values: unknown[] = [];
    try {
      for (const [index, request] of requests.entries()) {
        const id = String(index + 1);
        const reply = new Promise<unknown>((resolve, reject) => {
          const onMessage = (event: MessageEvent) => {
            const messages = ([] as unknown[]).concat(JSON.parse(String(event.data)));
            for (const message of messages as Array<Record<string, unknown>>) {
              if (message._tag === "Defect") reject(new Error(JSON.stringify(message.defect)));
              if (message._tag !== "Exit" || message.requestId !== id) continue;
              socket.removeEventListener("message", onMessage);
              const exit = message.exit as { _tag: string; value?: unknown; cause?: unknown };
              if (exit._tag === "Success") resolve(exit.value);
              else reject(new Error(`${request.tag} failed: ${JSON.stringify(exit.cause)}`));
            }
          };
          socket.addEventListener("message", onMessage);
        });
        socket.send(
          JSON.stringify({
            _tag: "Request",
            id,
            tag: request.tag,
            payload: request.payload,
            headers: [],
          }),
        );
        values.push(await reply);
      }
    } finally {
      socket.close();
    }
    return values;
  }, calls);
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
