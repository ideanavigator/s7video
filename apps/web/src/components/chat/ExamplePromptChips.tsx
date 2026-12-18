// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Example requests as chips (S7V-105, UX guide rule 6): a click puts the words in the chat box and
 * focuses it, without sending, so the editor can change them first.
 */
import { type ComposerThreadTarget, useComposerDraftStore } from "../../composerDraftStore";
import { dispatchSnapShotComposerFocus } from "../../lib/desktopSnapShot";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";

export function fillComposer(target: ComposerThreadTarget, text: string) {
  useComposerDraftStore.getState().setPrompt(target, text);
  // Focusing in this tick would put the caret in the old text, and the editor would write that
  // old text back over the new one; after the next paint the box holds the new words.
  requestAnimationFrame(dispatchSnapShotComposerFocus);
}

export function ExamplePromptChips(props: {
  readonly prompts: ReadonlyArray<string>;
  readonly target: ComposerThreadTarget | null;
  readonly label?: string;
  readonly className?: string;
}) {
  const { target } = props;
  if (target === null || props.prompts.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={props.label ?? "Example requests"}
      className={cn(
        "pointer-events-auto flex flex-wrap items-center justify-center gap-2",
        props.className,
      )}
    >
      {props.prompts.map((prompt) => (
        <Button
          key={prompt}
          size="compact"
          variant="outline"
          onClick={() => fillComposer(target, prompt)}
        >
          {prompt}
        </Button>
      ))}
    </div>
  );
}
