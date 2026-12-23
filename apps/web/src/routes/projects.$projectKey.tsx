import { Navigate, createFileRoute, redirect } from "@tanstack/react-router";

import { ProjectNotFound, ProjectPage } from "../components/projects/ProjectPage";
import { useEditorShell } from "../editorShell";
import { useSidebarProjectGroups } from "../hooks/useSidebarProjectGroups";
import { useAllEnvironmentProjectSnapshotsReady } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useVideoProjectSummaries } from "../state/videoProjects";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";

/**
 * s7video (S7V-149): a video project's page while the editor shell is on. Code projects, code
 * set-ups and the Developer setting keep T3 Code's project settings in Settings.
 */
function ProjectRouteView() {
  const { projectKey } = Route.useParams();
  const editorShell = useEditorShell();
  const groups = useSidebarProjectGroups();
  const ready = useAllEnvironmentProjectSnapshotsReady();
  const environmentId = usePrimaryEnvironmentId();
  const summaries = useVideoProjectSummaries(editorShell ? environmentId : null);
  const settings = (
    <Navigate
      to="/settings/projects"
      search={{ project: projectKey, machine: undefined }}
      replace
    />
  );
  if (!editorShell) return settings;
  if (!ready || summaries._tag === "loading") return null;
  const group = groups.find((candidate) => candidate.projectKey === projectKey);
  if (group === undefined || group.archived) return <ProjectNotFound />;
  // Unreadable summaries still show the page, which says so in its side panel.
  const member =
    summaries._tag === "unavailable"
      ? group.memberProjects[0]
      : group.memberProjects.find((candidate) => summaries.value.has(candidate.id));
  if (member === undefined) return settings;
  return (
    <ProjectPage
      key={projectKey}
      group={group}
      projectRef={scopeProjectRef(member.environmentId, member.id)}
    />
  );
}

export const Route = createFileRoute("/projects/$projectKey")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: ProjectRouteView,
});
