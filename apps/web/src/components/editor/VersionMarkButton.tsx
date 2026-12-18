// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useVersionRequestStore } from "../../editor/versionRequest";
import { useRightPanelStore } from "../../rightPanelStore";
import { useThreadShell } from "../../state/entities";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** "→ v12" on a video tool's row: opens the Editor's Versions with that version in view (S7V-103). */
export function VersionMarkButton(props: {
  readonly threadRef: ScopedThreadRef;
  readonly n: number;
}) {
  const projectId = useThreadShell(props.threadRef)?.projectId ?? null;
  if (projectId === null) return null;
  const label = `Open v${props.n} in Versions`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="compact"
            aria-label={label}
            onClick={(event) => {
              event.stopPropagation();
              useRightPanelStore.getState().openEditor(props.threadRef, projectId);
              useVersionRequestStore
                .getState()
                .request(
                  scopedProjectKey({ environmentId: props.threadRef.environmentId, projectId }),
                  props.n,
                );
            }}
            onKeyDown={(event) => event.stopPropagation()}
          />
        }
      >
        → v{props.n}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
