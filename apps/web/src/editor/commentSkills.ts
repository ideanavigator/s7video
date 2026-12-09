// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The two comment skills as the chat box knows them (S7V-085). Built-in skills go to Claude and
 * Codex only, so the chat says so when another assistant is asked for one, and a skill sent
 * with no comment in the message is held: the assistant would only answer that it has none.
 */
import type { ComposerContextRecord } from "@t3tools/contracts";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";

const COMMENT_SKILLS = [
  { slug: "fix-comments", name: "Fix comments", example: "fix these" },
  { slug: "review-comments", name: "Review comments", example: "tell me what you think of these" },
] as const;

/** The assistants that get the built-in skills; their menu already lists both. */
const SKILL_PROVIDERS = new Set<string>(["claudeAgent", "codex"]);

/**
 * What the / menu says when the typed words name a comment skill the current assistant does not
 * get (the menu has no match). Null for any other words, and for Claude and Codex, whose empty
 * menu means something else (skills hidden, turned off or still loading).
 */
export function commentSkillUnavailableText(query: string, provider: string): string | null {
  if (SKILL_PROVIDERS.has(provider)) return null;
  const typed = query
    .trim()
    .toLowerCase()
    .replace(/^\/+/u, "")
    .replace(/[\s_-]+/gu, " ");
  if (typed.length < 2) return null;
  const named = COMMENT_SKILLS.filter((skill) =>
    [skill.name.toLowerCase(), ...skill.name.toLowerCase().split(" ")].some((words) =>
      words.startsWith(typed),
    ),
  );
  const [first] = named;
  if (first === undefined) return null;
  const subject =
    named.length === 1
      ? `${first.name} works`
      : `${named.map((skill) => skill.name).join(" and ")} work`;
  return `${subject} with Claude and Codex. Here, type what you want, for example: ${first.example}.`;
}

/**
 * The message picks a comment skill and tags no comment. Only in a video project: elsewhere a
 * skill of the same name is someone's own and is sent as it is.
 */
export function isCommentSkillWithoutComments(
  prompt: string,
  records: ReadonlyArray<ComposerContextRecord>,
  videoProject: boolean,
): boolean {
  if (!videoProject) return false;
  const picked = [...prompt.matchAll(SKILL_MENTION_PATTERN)].some((match) =>
    COMMENT_SKILLS.some(
      (skill) => match[2] === skill.slug || match[2]?.endsWith(`:${skill.slug}`) === true,
    ),
  );
  if (!picked) return false;
  const tagged = new Set<string>(
    collectComposerContextReferences(prompt).map((occurrence) => occurrence.contextId),
  );
  return !records.some((record) => record.kind === "video-comment" && tagged.has(record.contextId));
}

export const noCommentsToast = () => ({
  type: "warning" as const,
  title: "No comments in this message",
  description: "Add them from the Comments tab, then send.",
});
