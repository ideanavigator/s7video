// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  deriveLogicalProjectKeyFromSettings,
  derivePhysicalProjectKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";

import { buildPhysicalToLogicalProjectKeyMap } from "../sidebarProjectGrouping";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useClientSettings } from "./useSettings";

/** The `$projectKey` of a project's page (`/projects/$projectKey`), as the sidebar groups it. */
export function useProjectPageKey(project: EnvironmentProject | null): string | null {
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const settings = useClientSettings(selectProjectGroupingSettings);
  if (project === null) return null;
  return (
    buildPhysicalToLogicalProjectKeyMap({ projects, settings, primaryEnvironmentId }).get(
      derivePhysicalProjectKey(project),
    ) ?? deriveLogicalProjectKeyFromSettings(project, settings)
  );
}
