// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Example requests an empty video project offers (S7V-105, UX guide rule 6). The set-up's
 * optional "What best describes you?" (S7V-147) stores `editorRole` in client settings; a role
 * puts its own requests first. With no role, or before that setting exists, the general set shows.
 */
import { useClientSettings } from "../hooks/useSettings";

export type EditorRole = "editor" | "marketer" | "creative-team" | "developer";

const GENERAL = ["Put my video on the timeline", "Cut the pauses", "Add captions"] as const;

const BY_ROLE: Record<EditorRole, ReadonlyArray<string>> = {
  editor: ["Remove the silences", "Put my video on the timeline", "Add captions"],
  marketer: ["Make a 15 s cut for Instagram", "Add captions", "Cut the pauses"],
  "creative-team": ["Put my video on the timeline", "Add music under it", "Add captions"],
  developer: GENERAL,
};

const ROLES: ReadonlySet<string> = new Set(Object.keys(BY_ROLE));

/** The role S7V-147 saves, read without depending on its schema; anything else is no role. */
export function editorRoleOf(settings: object): EditorRole | null {
  const role = "editorRole" in settings ? settings.editorRole : undefined;
  return typeof role === "string" && ROLES.has(role) ? (role as EditorRole) : null;
}

export function examplePrompts(role: EditorRole | null): ReadonlyArray<string> {
  return role === null ? GENERAL : BY_ROLE[role];
}

export function useExamplePrompts(): ReadonlyArray<string> {
  return examplePrompts(useClientSettings(editorRoleOf));
}
