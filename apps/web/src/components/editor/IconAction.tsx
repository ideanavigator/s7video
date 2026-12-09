// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** A row action as the UX guide wants it (rule 2): a lucide icon, named, with a tooltip. */
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function IconAction(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
  /** The action's key, shown after its name in the tooltip: "Save comment (Enter)". */
  readonly shortcut?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** A tool that stays chosen (S7V-083); the ring is focus, the filled look is the choice. */
  readonly pressed?: boolean | undefined;
  /** Where the tooltip opens; "top" for a row with something to read right under it. */
  readonly tooltipSide?: "top" | "bottom" | undefined;
  /** For a list with one Tab stop: -1 on the rows that are not the current one. */
  readonly tabIndex?: number | undefined;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant={props.pressed === true ? "secondary" : "ghost"}
            aria-label={props.label}
            aria-pressed={props.pressed}
            disabled={props.disabled}
            tabIndex={props.tabIndex}
            onClick={props.onClick}
          >
            {props.children}
          </Button>
        }
      />
      <TooltipPopup side={props.tooltipSide ?? "bottom"}>
        {props.shortcut === undefined ? props.label : `${props.label} (${props.shortcut})`}
      </TooltipPopup>
    </Tooltip>
  );
}
