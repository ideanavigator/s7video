// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  claudeRunFor,
  claudeSubscriptionLogin,
  codePromptCount,
  hiddenRunEnded,
  hiddenRunInput,
  pastedCodeInput,
  plainRunText,
} from "./claudeSignIn.logic";

describe("Claude sign-in in set-up (S7V-147)", () => {
  it("should install first when this Mac has no Claude app", () => {
    expect(claudeRunFor(undefined)).toBe("install");
    expect(claudeRunFor({ installed: false } as ServerProvider)).toBe("install");
    expect(claudeRunFor({ installed: true } as ServerProvider)).toBe("signIn");
  });

  it("should run the subscription sign-in and end the shell with it", () => {
    expect(hiddenRunInput(claudeSubscriptionLogin("claude auth login"))).toBe(
      "claude auth login --claudeai; exit\r",
    );
    expect(pastedCodeInput("  abc#123 \n")).toBe("abc#123\r");
  });

  it("should spot the paste-the-code prompt through colours", () => {
    const asked = "Opening browser\r\n\u001b[1mPaste code here if prompted > \u001b[0m";
    expect(codePromptCount("Opening browser to sign in")).toBe(0);
    expect(codePromptCount(asked)).toBe(1);
    expect(codePromptCount(`${asked}abc\r\n${asked}`)).toBe(2);
  });

  it("should show the output as plain text, last lines only", () => {
    const raw =
      "\u001b]0;claude\u0007\u001b[32mOpening browser\u001b[0m\r\nprogress 10%\rprogress 100%\r\nLogin successful.\r\n";
    expect(plainRunText(raw)).toBe("Opening browser\nprogress 100%\nLogin successful.");
    expect(plainRunText("a".repeat(50), 10)).toBe("a".repeat(10));
  });

  it("should treat closed as the end only once the run started", () => {
    expect(hiddenRunEnded("closed", false)).toBe(false);
    expect(hiddenRunEnded("closed", true)).toBe(true);
    expect(hiddenRunEnded("running", true)).toBe(false);
    expect(hiddenRunEnded("exited", false)).toBe(true);
    expect(hiddenRunEnded("error", false)).toBe(true);
  });
});
