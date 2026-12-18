// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The sidebar's Libraries row (S7V-148) leads here. Until S7V-151 builds the Libraries page, it
// goes to the projects list, where each project's files are.
import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/libraries")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
    throw redirect({ to: "/projects", replace: true });
  },
});
