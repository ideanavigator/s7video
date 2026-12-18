// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The Projects page (S7V-149). Code set-ups, and the editor with the Developer setting on, keep
// T3 Code's projects list in Settings.
import { Navigate, createFileRoute, redirect } from "@tanstack/react-router";

import { ProjectsPage } from "../components/projects/ProjectsGrid";
import { useEditorShell } from "../editorShell";

function ProjectsRouteView() {
  if (!useEditorShell()) {
    return (
      <Navigate
        to="/settings/projects"
        search={{ project: undefined, machine: undefined }}
        replace
      />
    );
  }
  return <ProjectsPage />;
}

export const Route = createFileRoute("/projects/")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: ProjectsRouteView,
});
