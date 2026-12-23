// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The start of a chat's header in the editor shell (S7V-148): Projects / <project> /, where each
// part goes back a level, and the New chat button at the header's end. When the header is narrow
// (the Editor open beside the chat), Projects becomes a back arrow and then the project its colour
// square, so the chat's name keeps the room. The breadcrumb is the `chat-breadcrumb` container.
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { Link } from "@tanstack/react-router";
import { ChevronLeftIcon, SquarePenIcon } from "lucide-react";

import { useProjectPageKey } from "~/hooks/useProjectPageKey";
import { cn } from "~/lib/utils";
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

/** Set on the breadcrumb's `WorkspaceBreadcrumb` so the lead below can give way to the chat name. */
export const CHAT_BREADCRUMB_CONTAINER = "@container/chat-breadcrumb";

// When a link shrinks to its icon, a pseudo-element reaches over the gap after it (not the item
// before it, which the breadcrumb clips) so the target stays 28x28 without moving the layout.
const LINK_CLASS_NAME =
  "relative inline-flex min-h-7 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function EditorChatBreadcrumbLead(props: { readonly project: EnvironmentProject }) {
  const { project } = props;
  const projectKey = useProjectPageKey(project);
  return (
    <>
      <WorkspaceBreadcrumbItem>
        <Tooltip>
          <TooltipTrigger
            render={
              <Link
                to={EDITOR_SIDEBAR_PATHS.projects}
                className={cn(
                  LINK_CLASS_NAME,
                  "@max-xl/chat-breadcrumb:before:absolute @max-xl/chat-breadcrumb:before:inset-y-0 @max-xl/chat-breadcrumb:before:left-0 @max-xl/chat-breadcrumb:before:-right-3",
                )}
              />
            }
          >
            <ChevronLeftIcon
              aria-hidden
              className="hidden size-4 shrink-0 @max-xl/chat-breadcrumb:block"
            />
            <WorkspaceBreadcrumbText className="@max-xl/chat-breadcrumb:sr-only">
              Projects
            </WorkspaceBreadcrumbText>
          </TooltipTrigger>
          <TooltipPopup side="top">All projects</TooltipPopup>
        </Tooltip>
      </WorkspaceBreadcrumbItem>
      {/* The back arrow needs no slash after it. */}
      <WorkspaceBreadcrumbSeparator className="@max-xl/chat-breadcrumb:hidden">
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
      <WorkspaceBreadcrumbItem className="shrink">
        <Tooltip>
          <TooltipTrigger
            render={
              <Link
                to="/projects/$projectKey"
                params={{ projectKey }}
                aria-label={`Open project ${project.title}`}
                className={cn(
                  LINK_CLASS_NAME,
                  "@max-sm/chat-breadcrumb:before:absolute @max-sm/chat-breadcrumb:before:inset-y-0 @max-sm/chat-breadcrumb:before:left-0 @max-sm/chat-breadcrumb:before:-right-4 @max-sm/chat-breadcrumb:before:z-10",
                )}
              />
            }
          >
            <ProjectSwatch project={project} />
            <WorkspaceBreadcrumbText
              className="max-w-40 @max-sm/chat-breadcrumb:sr-only @2xl/chat-breadcrumb:max-w-80"
              dir={textDirection(project.title)}
            >
              {project.title}
            </WorkspaceBreadcrumbText>
          </TooltipTrigger>
          <TooltipPopup side="top">{project.title}</TooltipPopup>
        </Tooltip>
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator>
        <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbSeparator>
    </>
  );
}

/** New chat in the chat's project, after the breadcrumb so the chat name keeps the room. */
export function EditorNewChatButton(props: {
  readonly project: EnvironmentProject;
  readonly onNewChat: () => void;
}) {
  const label = `New chat in ${props.project.title}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            size="icon-sm"
            variant="ghost-muted"
            className="shrink-0"
            onClick={props.onNewChat}
          />
        }
      >
        <SquarePenIcon />
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}
