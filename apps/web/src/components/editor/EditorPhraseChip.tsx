// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The Editor's empty states name a thing to say (S7V-105, UX guide rule 6); the phrase is a chip
 * that puts it in the chat box of the chat the Editor sits beside. Without a chat it stays text.
 */
import type { ScopedThreadRef } from "@t3tools/contracts";
import { createContext, use } from "react";

import { fillComposer } from "../chat/ExamplePromptChips";
import { Button } from "../ui/button";

export const EditorChatTarget = createContext<ScopedThreadRef | null>(null);

export function EditorPhraseChip(props: { readonly phrase: string }) {
  const threadRef = use(EditorChatTarget);
  if (threadRef === null) return null;
  return (
    <Button size="compact" variant="outline" onClick={() => fillComposer(threadRef, props.phrase)}>
      {props.phrase}
    </Button>
  );
}
