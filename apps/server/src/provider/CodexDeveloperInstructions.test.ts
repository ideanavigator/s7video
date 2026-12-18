import * as NodeAssert from "node:assert/strict";

import {
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  T3_CODE_ORCHESTRATION_SECTIONS,
  T3_CODE_VIDEO_EDIT_INSTRUCTIONS,
} from "@t3tools/provider-core/server/orchestrationInstructions";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([undefined, { browser: true, device: true }])(
      "keeps every entry within Codex's per-entry cap with tools %j",
      (availability) => {
        const context = buildCodexAdditionalContext(runtime, availability);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});

describe("Codex runtime context", () => {
  it("describes Markdown media support in the runtime context in both modes", () => {
    {
      const instructions = runtimeInstructions({
        model: "gpt-5.3-codex",
        reasoningEffort: "high",
      });
      NodeAssert.match(
        instructions,
        /<runtime_info>.*embed images, video, and audio.*Markdown image syntax with absolute file paths.*Link any other file.*absolute path.*files viewer.*<\/runtime_info>/,
      );
    }
  });

  it("flattens multiline metadata into single-line runtime info", () => {
    const instructions = runtimeInstructions({
      model: "gpt\n5.3\ncodex",
      reasoningEffort: " high\neffort ",
    });

    NodeAssert.match(instructions, /as gpt 5\.3 codex with high effort reasoning effort/);
    NodeAssert.doesNotMatch(instructions, /<runtime_info>[^<]*\n/);
  });
});

describe("Codex orchestration context", () => {
  it("routes subagents native first, delegate_task for the rest", () => {
    const orchestration = Object.entries(buildCodexAdditionalContext({ model: "gpt-6.1-sol" }))
      .filter(([key]) => key.startsWith("t3_code_orchestration_"))
      .map(([, entry]) => entry.value)
      .join("\n");

    NodeAssert.ok(orchestration.includes("use your native tool when the child uses your provider"));
    NodeAssert.ok(orchestration.includes("`run_in_background:false`"));
    NodeAssert.ok(orchestration.includes("A native type running another provider's model"));
    NodeAssert.ok(
      orchestration.includes("Every new delegate review or re-check is a new `delegate_task`"),
    );
    NodeAssert.ok(orchestration.includes("never a `t3_thread_send`"));
    NodeAssert.ok(!orchestration.includes("inheritedOptions"));
    NodeAssert.ok(!orchestration.includes("Prefer native"));
    // The ACP terminal fallback is ACP-only; Codex agents never need it.
    NodeAssert.ok(!orchestration.includes("acp-mcp-call"));
  });
});

describe("Codex device context", () => {
  it("adds the shared device block only when the session holds device access", () => {
    const tools = (device: boolean) =>
      buildCodexAdditionalContext({ model: "gpt-6.1-sol" }, { browser: true, device }).t3_code_tools
        ?.value ?? "";

    NodeAssert.ok(tools(true).includes(T3_CODE_DEVICE_TOOL_INSTRUCTIONS));
    NodeAssert.ok(!tools(true).includes("ToolSearch"));
    NodeAssert.ok(!tools(false).includes("## T3 Code devices"));
  });
});

describe("Codex video edit context", () => {
  it("tells only a video session to undo with the video tools, not git", () => {
    const tools = (video: boolean) =>
      buildCodexAdditionalContext({ model: "gpt-6.1-sol" }, { browser: true, device: false, video })
        .t3_code_tools?.value ?? "";

    NodeAssert.ok(tools(true).includes(T3_CODE_VIDEO_EDIT_INSTRUCTIONS));
    NodeAssert.ok(T3_CODE_VIDEO_EDIT_INSTRUCTIONS.includes("git"));
    NodeAssert.ok(!tools(true).includes("ToolSearch"));
    NodeAssert.ok(!tools(false).includes("video_ tools"));
    // S7V-086 added the item-edits sentence (about +120 B, in the Sprint 07 budget forecast).
    NodeAssert.ok(T3_CODE_VIDEO_EDIT_INSTRUCTIONS.includes("video_edit_items"));
    // S7V-085 added the comment sentence (+121 B).
    NodeAssert.ok(T3_CODE_VIDEO_EDIT_INSTRUCTIONS.includes("video_comment_resolve"));
    // S7V-096 added the plain-report sentence (+85 B).
    NodeAssert.ok(T3_CODE_VIDEO_EDIT_INSTRUCTIONS.includes("one plain sentence what it did"));
    NodeAssert.ok(Buffer.byteLength(T3_CODE_VIDEO_EDIT_INSTRUCTIONS, "utf8") <= 580);
  });

  // S7V-072: a video project hides every coding tool, so their sections go with them.
  it("gives a video session only the runtime and video entries", () => {
    const context = (video: boolean) =>
      buildCodexAdditionalContext({ model: "gpt-6.1-sol" }, { browser: true, device: true, video });
    const video = context(true);
    NodeAssert.deepStrictEqual(Object.keys(video), ["t3_code_runtime", "t3_code_tools"]);
    NodeAssert.strictEqual(video.t3_code_tools?.value, T3_CODE_VIDEO_EDIT_INSTRUCTIONS);
    const text = JSON.stringify(video);
    for (const hidden of ["delegate_task", "html_preview", "preview_", "device_open"]) {
      NodeAssert.ok(!text.includes(hidden), hidden);
    }
    NodeAssert.deepStrictEqual(
      Object.keys(context(false)).filter((key) => key.startsWith("t3_code_orchestration_")),
      T3_CODE_ORCHESTRATION_SECTIONS.map(
        (_, index) => `t3_code_orchestration_${String(index + 1).padStart(2, "0")}`,
      ),
    );
  });
});

function runtimeInstructions(runtime: Parameters<typeof buildCodexAdditionalContext>[0]) {
  return buildCodexAdditionalContext(runtime).t3_code_runtime!.value;
}
