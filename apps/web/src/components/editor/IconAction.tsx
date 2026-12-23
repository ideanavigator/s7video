// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/** A row action as the UX guide wants it (rule 2): a lucide icon, named, with a tooltip. */
import type { ReactElement, ReactNode } from "react";

import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function IconAction(props: {
  readonly label: string;
  readonly onClick?: (() => void) | undefined;
  readonly children: ReactNode;
  /** What it does, when the name says which thing: "Preview this version" for "Preview v14". */
  readonly tooltip?: string | undefined;
  /** The action's key, shown after its name in the tooltip: "Save comment (Enter)". */
  readonly shortcut?: string | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * A disabled action that stays focusable and keeps its tooltip, to say what it would do or why
   * it can't (S7V-104).
   */
  readonly explainDisabled?: boolean | undefined;
  /** A tool that stays chosen (S7V-083); the ring is focus, the filled look is the choice. */
  readonly pressed?: boolean | undefined;
  /** Where the tooltip opens; "top" for a row with something to read right under it. */
  readonly tooltipSide?: "top" | "bottom" | undefined;
  /** For a list with one Tab stop: -1 on the rows that are not the current one. */
  readonly tabIndex?: number | undefined;
  /** Another element to render as, such as a router link. */
  readonly render?: ReactElement | undefined;
  /** "media-close" for a close over the picture: white on dark in both themes. */
  readonly variant?: "media-close" | undefined;
}) {
  const words = props.tooltip ?? props.label;
  const explained = props.disabled === true && props.explainDisabled === true;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant={props.variant ?? (props.pressed === true ? "secondary" : "ghost")}
            aria-label={props.label}
            aria-pressed={props.pressed}
            aria-disabled={explained ? true : undefined}
            disabled={explained ? undefined : props.disabled}
            tabIndex={props.tabIndex}
            onClick={explained ? undefined : props.onClick}
            render={props.render}
          >
            {props.children}
          </Button>
        }
      />
      <TooltipPopup side={props.tooltipSide ?? "bottom"}>
        {props.shortcut === undefined ? words : `${words} (${props.shortcut})`}
      </TooltipPopup>
    </Tooltip>
  );
}
