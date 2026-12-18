// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";

import { describe, expect, it } from "@effect/vitest";

import { parseReplayTurns, SCENARIOS, streamChunks } from "./dev-replay-agent.ts";

interface AgentMessage {
  readonly id?: number;
  readonly method?: string;
  readonly params?: {
    readonly update?: {
      readonly sessionUpdate?: string;
      readonly toolCallId?: string;
      readonly status?: string;
    };
  };
  readonly result?: { readonly sessionId?: string; readonly stopReason?: string };
  readonly error?: { readonly code?: number };
}

/**
 * Runs the agent over stdio and returns every message it sent until each request is answered.
 * Permission requests get `permissionResult`.
 */
async function talkToAgent(
  requests: ReadonlyArray<(sessionId: string) => object>,
  permissionResult: object = { outcome: { outcome: "selected", optionId: "allow-once" } },
) {
  const agent = NodeChildProcess.spawn(
    process.execPath,
    [NodeURL.fileURLToPath(new URL("./dev-replay-agent.ts", import.meta.url))],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = NodeReadline.createInterface({ input: agent.stdout })[Symbol.asyncIterator]();
  const received: Array<AgentMessage> = [];
  let sessionId = "";
  try {
    for (const [index, request] of requests.entries()) {
      agent.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: index + 1, ...request(sessionId) })}\n`,
      );
      for (;;) {
        const message = JSON.parse((await lines.next()).value as string) as AgentMessage;
        received.push(message);
        if (message.method === "session/request_permission") {
          const answer = { jsonrpc: "2.0", id: message.id, result: permissionResult };
          agent.stdin.write(`${JSON.stringify(answer)}\n`);
        }
        if (message.id !== index + 1 || message.method !== undefined) continue;
        sessionId = message.result?.sessionId ?? sessionId;
        break;
      }
    }
  } finally {
    agent.kill();
  }
  return { sessionId, received };
}

describe("dev replay agent", () => {
  it("keeps sessions and tool ids unique across processes and reloads", async () => {
    const prompt = (sessionId: string) => ({ method: "session/prompt", params: { sessionId } });
    const selectTodoList = (sessionId: string) => ({
      method: "session/set_model",
      params: { sessionId, modelId: "todo-list" },
    });
    const run = () =>
      talkToAgent([
        () => ({ method: "session/new", params: { cwd: "/tmp" } }),
        selectTodoList,
        prompt,
        prompt,
      ]);
    const [first, second] = await Promise.all([run(), run()]);
    expect(first.sessionId).not.toBe(second.sessionId);
    // A server restart loads the same session in a new agent process.
    const reloaded = await talkToAgent([
      () => ({ method: "session/load", params: { sessionId: first.sessionId, cwd: "/tmp" } }),
      () => selectTodoList(first.sessionId),
      () => prompt(first.sessionId),
    ]);
    const toolCallIds = [...first.received, ...reloaded.received].flatMap((message) =>
      message.params?.update?.toolCallId === undefined ? [] : [message.params.update.toolCallId],
    );
    expect(new Set(toolCallIds).size).toBe(6);
  });

  it.each(SCENARIOS)("$id plays a turn without session setup frames", ({ file }) => {
    const turns = parseReplayTurns(NodeFS.readFileSync(new URL(file, import.meta.url), "utf8"));
    expect(turns.length).toBeGreaterThan(0);
    const updates = turns.flatMap((turn) =>
      turn.frames.flatMap(({ frame }) =>
        frame.method === "session/update"
          ? [(frame.params as { update: { sessionUpdate: string } }).update.sessionUpdate]
          : [],
      ),
    );
    expect(updates).toContain("agent_message_chunk");
    expect(updates).not.toContain("available_commands_update");
  });

  it("runs video-showcase's tool calls through the app's MCP tools, feeding results to later calls (S7V-103)", async () => {
    const workspace = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dev-replay-video-"));
    NodeFS.writeFileSync(NodePath.join(workspace, "b-take.mp4"), "");
    NodeFS.writeFileSync(NodePath.join(workspace, "a-take.webm"), "");
    // Stands in for the app's `acp-mcp-call` CLI: answers each tool, and refuses the canvas.
    const fakeCli = `
      const [, command, tool, input] = process.argv;
      const answers = {
        video_import: { media: "clip-1" },
        video_probe: { media: "clip-1", durationFrames: 240 },
      };
      const result = tool === "video_canvas"
        ? { isError: true, content: [{ type: "text", text: "No canvas today." }] }
        : { structuredContent: answers[tool] ?? { tool, command, input: JSON.parse(input), endpoint: process.env.T3_ACP_MCP_ENDPOINT, itemIds: ["item-7"] } };
      process.stdout.write(JSON.stringify(result));
    `;
    const mcpServers = [
      {
        name: "t3-code",
        command: process.execPath,
        args: ["-e", fakeCli, "acp-mcp-bridge"],
        env: [{ name: "T3_ACP_MCP_ENDPOINT", value: "http://127.0.0.1:1/mcp" }],
      },
    ];
    try {
      const { received } = await talkToAgent([
        () => ({ method: "session/new", params: { cwd: workspace, mcpServers } }),
        (sessionId) => ({
          method: "session/set_model",
          params: { sessionId, modelId: "video-showcase" },
        }),
        (sessionId) => ({ method: "session/prompt", params: { sessionId } }),
        // The second turn trims the clip the first one placed.
        (sessionId) => ({ method: "session/prompt", params: { sessionId } }),
      ]);
      const updates = received.flatMap((message) =>
        message.params?.update === undefined
          ? []
          : [message.params.update as Record<string, unknown> & { toolCallId?: string }],
      );
      const started = (id: string) =>
        updates.find((u) => u.sessionUpdate === "tool_call" && u.toolCallId?.endsWith(`-${id}`));
      const ended = (id: string) =>
        updates.find(
          (u) => u.sessionUpdate === "tool_call_update" && u.toolCallId?.endsWith(`-${id}`),
        );

      expect(started("import")).toMatchObject({
        status: "in_progress",
        rawInput: {
          server: "t3-code",
          tool: "video_import",
          arguments: { path: NodePath.join(workspace, "a-take.webm") },
        },
        _meta: { is_mcp_tool_call: true },
      });
      expect(started("import")?._meta).not.toHaveProperty("t3DevReplayLiveCall");
      expect(ended("assemble")).toMatchObject({
        status: "completed",
        rawOutput: {
          tool: "video_assemble",
          command: "acp-mcp-call",
          input: { items: [{ mediaId: "clip-1", in: 0, duration: 240 }] },
          endpoint: "http://127.0.0.1:1/mcp",
        },
      });
      expect(ended("trim")).toMatchObject({
        status: "completed",
        rawOutput: { input: { ops: [{ op: "trim", itemId: "item-7", edge: "end" }] } },
      });
      expect(ended("canvas")).toMatchObject({
        status: "failed",
        content: [{ type: "content", content: { type: "text", text: "No canvas today." } }],
      });
      expect(received.at(-1)?.result?.stopReason).toBe("end_turn");
    } finally {
      NodeFS.rmSync(workspace, { recursive: true, force: true });
    }
  });

  it("keeps permission requests and the recorded stop reason in order", () => {
    const turns = parseReplayTurns(
      NodeFS.readFileSync(new URL(SCENARIOS[0].file, import.meta.url), "utf8"),
    );
    const methods = turns[0]!.frames.map(({ frame }) => frame.method);
    expect(methods).toContain("session/request_permission");
    expect(turns[0]!.stopReason).toBe("end_turn");
  });

  it("rejects an unknown scenario instead of playing another one", async () => {
    const { received } = await talkToAgent([
      () => ({ method: "session/new", params: { cwd: "/tmp" } }),
      (sessionId) => ({ method: "session/set_model", params: { sessionId, modelId: "typo" } }),
    ]);
    expect(received.at(-1)?.error?.code).toBe(-32602);
  });

  it("ends the turn with a failed tool call when the user rejects an approval", async () => {
    const { received } = await talkToAgent(
      [
        () => ({ method: "session/new", params: { cwd: "/tmp" } }),
        (sessionId) => ({ method: "session/prompt", params: { sessionId } }),
      ],
      { outcome: { outcome: "selected", optionId: "reject-once" } },
    );
    const updates = received.flatMap((message) =>
      message.params?.update === undefined ? [] : [message.params.update],
    );
    expect(updates.at(-1)).toMatchObject({ sessionUpdate: "tool_call_update", status: "failed" });
    expect(updates.some((update) => update.toolCallId?.endsWith("showcase-test"))).toBe(false);
    expect(received.at(-1)?.result?.stopReason).toBe("end_turn");
  });

  it("ends the turn as cancelled when the client cancels an open approval", async () => {
    const { received } = await talkToAgent(
      [
        () => ({ method: "session/new", params: { cwd: "/tmp" } }),
        (sessionId) => ({ method: "session/prompt", params: { sessionId } }),
      ],
      { outcome: { outcome: "cancelled" } },
    );
    const requestIndex = received.findIndex(
      (message) => message.method === "session/request_permission",
    );
    expect(received.slice(requestIndex + 1).some((message) => message.method !== undefined)).toBe(
      false,
    );
    expect(received.at(-1)?.result?.stopReason).toBe("cancelled");
  });

  it("leaves frames after a prompt's response out of that turn", () => {
    const update = (text: string) => ({
      type: "emit_inbound",
      frame: {
        kind: "notification",
        method: "session/update",
        params: {
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
        },
      },
    });
    const transcript = [
      { type: "expect_outbound", frame: { kind: "request", method: "session/prompt" } },
      update("root"),
      { type: "emit_inbound", frame: { kind: "response", method: "session/prompt", result: {} } },
      update("background"),
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n");
    const turns = parseReplayTurns(transcript);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.frames).toHaveLength(1);
  });

  it("streams text in chunks that rebuild the original", () => {
    const text = "One two three four five\n\n```ts\nx\n```";
    const chunks = streamChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).toBe(text);
  });
});
