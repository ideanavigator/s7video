import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

interface PanelTabCloseButtonProps {
  children: ReactNode;
  label: string;
  onClick: () => void;
  tooltip?: string;
  /** "roomy" is a 32 px target, for a tab bar with room for it (s7video, S7V-104). */
  size?: "default" | "roomy";
}

export function PanelTabCloseButton({
  children,
  label,
  onClick,
  tooltip,
  size = "default",
}: PanelTabCloseButtonProps) {
  const roomy = size === "roomy";
  const button = (
    <button
      type="button"
      className={cn(
        "cursor-pointer group/close relative flex shrink-0 items-center justify-center hover:bg-muted",
        roomy ? "size-8 rounded-md" : "size-4 rounded-sm",
      )}
      aria-label={label}
      onClick={onClick}
    >
      <span
        className={cn(
          "relative flex items-center justify-center group-hover/tab:hidden group-focus-visible/close:hidden",
          roomy ? "size-4" : "size-3",
        )}
      >
        {children}
      </span>
      <X
        className={cn(
          "hidden group-hover/tab:block group-focus-visible/close:block",
          roomy ? "size-4" : "size-3",
        )}
      />
    </button>
  );

  if (!tooltip) return button;

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup>{tooltip}</TooltipPopup>
    </Tooltip>
  );
}
