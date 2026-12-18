// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The sidebar's Libraries row (S7V-148) leads here: the Libraries page with the first library chosen.
import { createFileRoute, redirect } from "@tanstack/react-router";

import { LibrariesPage } from "../components/libraries/LibrariesPage";

export const Route = createFileRoute("/libraries/")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: () => <LibrariesPage libraryId={null} />,
});
