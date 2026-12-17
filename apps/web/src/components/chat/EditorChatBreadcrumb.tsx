// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The start of a chat's header in the editor shell (S7V-148): Projects / <project> /, where each
// part goes back a level, and a button that starts a new chat in the project.
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { Link } from "@tanstack/react-router";
import { SquarePenIcon } from "lucide-react";

import { useProjectPageKey } from "~/hooks/useProjectPageKey";
import { textDirection } from "~/textDirection";
import { ProjectSwatch } from "../ProjectSwatch";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { EDITOR_SIDEBAR_PATHS } from "../sidebar/EditorSidebar.logic";

const LINK_CLASS_NAME =
  "inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function EditorChatBreadcrumbLead(props: {
  readonly project: EnvironmentProject;
  readonly onNewChat: () => void;
}) {
  const { project } = props;
  const projectKey = useProjectPageKey(project);
  return (
    <>
      <WorkspaceBreadcrumbItem>
        <Link to={EDITOR_SIDEBAR_PATHS.projects} className={LINK_CLASS_NAME}>
          <WorkspaceBreadcrumbText>Projects</WorkspaceBreadcrumbText>
        </Link>
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
      <WorkspaceBreadcrumbItem className="shrink">
        {/* One wrapper, so ChatHeader's width measure sees the name and the button together. */}
        <span className="inline-flex min-w-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Link
                  to="/projects/$projectKey"
                  params={{ projectKey: projectKey ?? project.id }}
                  aria-label={`Open project ${project.title}`}
                  className={LINK_CLASS_NAME}
                />
              }
            >
              <ProjectSwatch projectId={project.id} />
              <WorkspaceBreadcrumbText className="max-w-40" dir={textDirection(project.title)}>
                {project.title}
              </WorkspaceBreadcrumbText>
            </TooltipTrigger>
            <TooltipPopup side="top">Open {project.title}</TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={`New chat in ${project.title}`}
                  size="icon-sm"
                  variant="ghost-muted"
                  onClick={props.onNewChat}
                />
              }
            >
              <SquarePenIcon />
            </TooltipTrigger>
            <TooltipPopup side="top">New chat in {project.title}</TooltipPopup>
          </Tooltip>
        </span>
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
    </>
  );
}
