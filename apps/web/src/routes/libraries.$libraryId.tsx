// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The Libraries page with one library chosen (S7V-151); a project page's library link leads here.
import { createFileRoute, redirect } from "@tanstack/react-router";

import { LibrariesPage } from "../components/libraries/LibrariesPage";

function LibraryRouteView() {
  const { libraryId } = Route.useParams();
  return <LibrariesPage libraryId={libraryId} />;
}

export const Route = createFileRoute("/libraries/$libraryId")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: LibraryRouteView,
});
