import {
  createFileRoute,
  redirect,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { EnvironmentId } from "@t3tools/contracts";
import { BRAND } from "@t3tools/shared/brand";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { NoProjectsHero } from "../components/NoProjectsHero";
import { EditorSetupWizard } from "../components/onboarding/EditorSetupWizard";
import { WelcomeWizard } from "../components/onboarding/WelcomeWizard";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useClientSettings } from "../hooks/useSettings";
import { resolveSetupFlavour } from "../onboarding/firstRun.logic";
import { usePrimaryEnvironmentId } from "../state/environments";

const decodeEnvironmentId = Schema.decodeOption(EnvironmentId);

export const Route = createFileRoute("/welcome")({
  // `?setup=editor` is how Settings' "Run set-up again" asks for s7video's own set-up (S7V-147).
  validateSearch: (raw: Record<string, unknown>): { readonly setup?: "editor" } =>
    raw.setup === "editor" ? { setup: "editor" } : {},
  beforeLoad: ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: WelcomeRouteView,
});

function WelcomeRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { setup } = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const hash = useLocation({ select: (location) => location.hash });
  const resumeEnvironmentId = hash.startsWith("agents:")
    ? Option.getOrUndefined(decodeEnvironmentId(hash.slice("agents:".length)))
    : undefined;
  // The root can remount this pending outlet after navigation; do not reopen setup.
  const isWelcomeRoute = useLocation({ select: (location) => location.pathname === "/welcome" });
  const [dismissed, setDismissed] = useState(false);
  const openNewThread = useNewThreadHandler();
  const localAvailable = authGateState.status === "authenticated";
  const developerSettingOn = useClientSettings((settings) => settings.showDeveloperSettings);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const flavour = resolveSetupFlavour({
    editorBuild: BRAND.features.editorShell,
    developerSettingOn,
    localAvailable,
    resumeEnvironmentId,
    primaryEnvironmentId,
    requested: setup,
  });
  const open = isWelcomeRoute && !dismissed;

  if (flavour === "editor") {
    return (
      <>
        <main className="h-dvh bg-background" />
        {open ? (
          <EditorSetupWizard
            resumeAtAssistant={resumeEnvironmentId !== undefined}
            onDone={async () => {
              setDismissed(true);
              // A new video project has already opened its first chat; otherwise go home.
              if (router.state.location.pathname === "/welcome") {
                await navigate({ to: "/", replace: true });
              }
            }}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <NoProjectsHero />
      {open ? (
        <WelcomeWizard
          localAvailable={localAvailable}
          resumeEnvironmentId={resumeEnvironmentId}
          onDone={async (projectRef) => {
            setDismissed(true);
            if (projectRef !== undefined) {
              await openNewThread(projectRef, { replace: true }).catch(() =>
                navigate({ to: "/", replace: true }),
              );
              return;
            }
            await navigate({ to: "/", replace: true });
          }}
        />
      ) : null}
    </>
  );
}
