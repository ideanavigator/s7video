// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Claude's sign-in in set-up (S7V-147), run for the editor in a terminal they never see. Claude
 * has no managed sign-in, so set-up runs the Claude app's own `auth login` (or its installer),
 * presses Enter itself, and reads the output only to spot the one prompt that needs the editor:
 * the code to paste when the browser can't hand the sign-in back.
 */
import type { ServerProvider } from "@t3tools/contracts";

export type ClaudeRun = "install" | "signIn";

/** Install first when this Mac has no Claude app; otherwise sign in. */
export function claudeRunFor(provider: ServerProvider | undefined): ClaudeRun {
  return provider?.installed === true ? "signIn" : "install";
}

/** A subscription sign-in, so the command never stops to ask which kind of account. */
export function claudeSubscriptionLogin(loginCommand: string): string {
  return `${loginCommand} --claudeai`;
}

/** Runs the command and ends the shell with it, so the session's exit says the run is over. */
export function hiddenRunInput(command: string): string {
  return `${command}; exit\r`;
}

/** What the editor typed into the paste-the-code field, sent as if pressed Enter. */
export function pastedCodeInput(code: string): string {
  return `${code.trim()}\r`;
}

const CODE_PROMPT = "Paste code here";

/** How many times the sign-in has asked for a code; one more than answered means it's waiting. */
export function codePromptCount(output: string): number {
  return output.split(CODE_PROMPT).length - 1;
}

// CSI and OSC escape sequences, then any other control character but newline and tab.
const ESCAPES =
  /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/gu;
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f]/gu;

/** The run's output as plain text for "Show details": no colours or cursor moves, the last lines. */
export function plainRunText(output: string, maxCharacters = 4000): string {
  const plain = output
    .replace(/\r\n/gu, "\n")
    .replace(ESCAPES, "")
    .split("\n")
    .map((line) => line.split("\r").at(-1) ?? "")
    .join("\n")
    .replace(CONTROLS, "")
    .trim();
  return plain.length > maxCharacters ? plain.slice(plain.length - maxCharacters) : plain;
}

/** The hidden shell has finished: it exited, failed, or was closed after it had started. */
export function hiddenRunEnded(
  status: "starting" | "running" | "exited" | "error" | "closed",
  started: boolean,
): boolean {
  return status === "exited" || status === "error" || (status === "closed" && started);
}
