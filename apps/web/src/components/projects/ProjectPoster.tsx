// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// A frame of a project's latest cut (S7V-149), drawn by the server once per change. Before the
// edit shows a picture, or while it loads, the project's colour fills the space instead.
import { type ColouredProject, projectColourVariable } from "@t3tools/shared/projectColour";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useVideoProjectPoster } from "../../state/videoProjects";

export function ProjectPoster(props: {
  readonly project: ColouredProject;
  readonly projectRef: ScopedProjectRef;
  readonly hasPicture: boolean;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  const url = useVideoProjectPoster(props.hasPicture ? props.projectRef : null);
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const shown = url !== null && url !== brokenUrl ? url : null;
  return (
    <div
      className={cn("relative aspect-video w-full overflow-hidden", props.className)}
      data-project-poster={shown === null ? "colour" : "frame"}
      style={{ backgroundColor: projectColourVariable(props.project) }}
    >
      {shown === null ? null : (
        <img
          src={shown}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
          onError={() => setBrokenUrl(shown)}
        />
      )}
      {props.children}
    </div>
  );
}
