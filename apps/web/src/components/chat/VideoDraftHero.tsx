// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A video project's empty chat (S7V-105), as a draft or a chat made with the project (S7V-149):
 * it asks what to make and offers example requests that drop into the chat box. Code projects keep
 * T3's heading.
 */
import type { ReactNode } from "react";

import type { ComposerThreadTarget } from "../../composerDraftStore";
import { useExamplePrompts } from "../../editor/examplePrompts";
import { ExamplePromptChips } from "./ExamplePromptChips";

export function VideoDraftHero(props: {
  readonly name: ReactNode;
  readonly target: ComposerThreadTarget | null;
}) {
  const prompts = useExamplePrompts();
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col items-center gap-4">
      <h1 className="w-full text-balance text-center font-normal text-2xl text-foreground tracking-tight sm:text-3xl">
        What should we make with <span className="font-medium">{props.name}</span>?
      </h1>
      <ExamplePromptChips prompts={prompts} target={props.target} />
    </div>
  );
}
