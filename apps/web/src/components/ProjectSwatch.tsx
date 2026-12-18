// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// A project's colour square (S7V-148). The sidebar, the chat header, the Projects page and Search
// show it, so a project reads as the same colour everywhere. Pass the project shell; for a project
// group pass the group's snapshot (its representative project). See `projectColour.ts`.
import { type ColouredProject, projectColourVariable } from "@t3tools/shared/projectColour";
import { FolderIcon } from "lucide-react";

import { cn } from "~/lib/utils";

/** `folder` marks a row that is the project itself, beside rows that are its chats. */
export function ProjectSwatch(props: {
  readonly project: ColouredProject;
  readonly shape?: "square" | "folder";
  readonly className?: string | undefined;
}) {
  if (props.shape === "folder") {
    return (
      <FolderIcon
        aria-hidden
        data-project-swatch={props.project.id}
        className={cn("size-4 shrink-0", props.className)}
        fill="currentColor"
        style={{ color: projectColourVariable(props.project) }}
      />
    );
  }
  return (
    <span
      aria-hidden
      data-project-swatch={props.project.id}
      className={cn("inline-block size-3 shrink-0 rounded-sm", props.className)}
      style={{ backgroundColor: projectColourVariable(props.project) }}
    />
  );
}
