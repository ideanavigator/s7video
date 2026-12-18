// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Where a new video project is saved (S7V-149, S7V-103 AC-1): hidden behind a quiet link until
 * asked for, then the projects folder. New projects always go there (there is no setting to move
 * it), each in a folder of its own whose name the server picks (`-2` when one is taken).
 */
import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { FolderOpenIcon } from "lucide-react";
import { useState } from "react";

import { useCanRevealFiles } from "../../editor/exportFiles";
import { serverEnvironment } from "../../state/server";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

export function SaveLocation(props: { readonly environmentId: EnvironmentId }) {
  const [shown, setShown] = useState(false);
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const canReveal = useCanRevealFiles(props.environmentId);
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const root = config?.newProjectsRoot ?? null;
  if (root === null) return null;
  if (!shown) {
    return (
      <Button
        type="button"
        size="sm"
        variant="link"
        className="self-start"
        onClick={() => setShown(true)}
      >
        <FolderOpenIcon aria-hidden />
        Change where it's saved
      </Button>
    );
  }
  const showInFinder = async () => {
    const result = await openInEditor({
      environmentId: props.environmentId,
      input: { cwd: root, editor: "file-manager", reveal: false },
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: "Couldn't open the folder in Finder" });
    }
  };
  return (
    <div role="group" aria-label="Where it's saved" className="flex flex-col gap-1 text-sm">
      <span className="text-muted-foreground">
        New video projects are saved in this folder, each in a folder of its own:
      </span>
      <code className="break-all rounded-md bg-muted px-2 py-1 text-xs">{root}</code>
      {canReveal ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => void showInFinder()}
        >
          <FolderOpenIcon aria-hidden />
          Show in Finder
        </Button>
      ) : null}
    </div>
  );
}
