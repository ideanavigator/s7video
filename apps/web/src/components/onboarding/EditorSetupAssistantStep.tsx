// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Set-up's Assistant step (S7V-147): ChatGPT or Claude, each through the sign-in the app already
 * has. ChatGPT uses the managed Codex sign-in (`CodexSetupSection`). Claude has no managed
 * sign-in, so its card runs the Claude app's own sign-in, which opens the browser, in the small
 * set-up terminal T3 Code's wizard uses. Command-line agents stay under Advanced.
 */
import { useAtomValue } from "@effect/atom-react";
import {
  AuthTerminalOperateScope,
  defaultInstanceIdForDriver,
  type EnvironmentId,
  isManagedDriverAllowed,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { ArrowRightIcon, CheckIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  getOnboardingProviderState,
  resolveOnboardingProviderInstallCommand,
  resolveOnboardingProviderLoginCommand,
  selectOnboardingProvidersByDriver,
} from "../../onboarding/providerReadiness.logic";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { CodexSetupSection } from "../settings/CodexSetupSection";
import { readCodexSetupMode } from "../settings/CodexSetupSection.logic";
import { getProviderSummary } from "../settings/providerStatus";
import { buildProviderInstanceUpdatePatch } from "../settings/SettingsPanels.logic";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Spinner } from "../ui/spinner";
import { SetupStepHeading } from "./EditorSetupParts";
import {
  AgentCard,
  AgentInstallTerminal,
  type AgentTerminalSession,
  type OnboardingAgentDriver,
} from "./WelcomeWizard";

const CODEX = ProviderDriverKind.make("codex");
const CLAUDE = ProviderDriverKind.make("claudeAgent");

const configObject = (config: unknown): Record<string, unknown> =>
  config !== null && typeof config === "object" ? (config as Record<string, unknown>) : {};

export function AssistantStep(props: {
  readonly environmentId: EnvironmentId;
  readonly onBack: () => void;
  readonly onContinue: () => void;
}) {
  const { environmentId } = props;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const update = useAtomCommand(serverEnvironment.updateSettings, "Assistant settings");
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const [terminal, setTerminal] = useState<AgentTerminalSession | null>(null);
  // Claude's sign-in ran and its window closed; if Claude still isn't ready, it didn't finish.
  const [claudeTried, setClaudeTried] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks this Mac's server for a fresh read of ChatGPT and Claude when the step opens
  useEffect(() => {
    void refreshProviders({ environmentId, input: {} });
  }, [environmentId, refreshProviders]);

  const byDriver = selectOnboardingProvidersByDriver(providers);
  const codex = byDriver.get(CODEX);
  const claude = byDriver.get(CLAUDE);
  const policy = serverConfig?.managedPolicy;
  const chatGptAllowed = isManagedDriverAllowed(policy, CODEX);
  const claudeAllowed = isManagedDriverAllowed(policy, CLAUDE);
  const settings = serverConfig?.settings;
  const codexInstanceId = codex?.instanceId ?? defaultInstanceIdForDriver(CODEX);
  const codexInstance: ProviderInstanceConfig = settings?.providerInstances[codexInstanceId] ?? {
    driver: CODEX,
    config: {},
  };
  const codexMode = readCodexSetupMode(codexInstance.config);
  const codexCliChosen = configObject(codexInstance.config).setupMode === "existing";
  const anyReady = [codex, claude].some(
    (provider) => getOnboardingProviderState(provider) === "ready",
  );

  /** Turns an assistant on, with any extra launch settings. */
  const enable = (
    driver: ProviderDriverKind,
    instanceId: ProviderInstanceId,
    extra: Record<string, unknown> = {},
  ) => {
    if (settings === undefined) return;
    const instance = settings.providerInstances[instanceId] ?? { driver, config: {} };
    void update({
      environmentId,
      input: {
        patch: buildProviderInstanceUpdatePatch({
          settings,
          instanceId,
          instance: {
            ...instance,
            enabled: true,
            config: { ...configObject(instance.config), enabled: true, ...extra },
          },
        }),
      },
    });
  };

  /** The sign-in (or install) command, ready in the small set-up terminal. */
  const openSignIn = (driver: OnboardingAgentDriver, provider: ServerProvider | undefined) => {
    if (serverConfig === null || !readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
      return;
    }
    const instanceId =
      provider?.instanceId ?? defaultInstanceIdForDriver(ProviderDriverKind.make(driver));
    if (provider !== undefined && !provider.enabled)
      enable(ProviderDriverKind.make(driver), instanceId);
    const os = serverConfig.environment.platform.os;
    setTerminal({
      environmentId,
      driver,
      providerInstanceId: instanceId,
      cwd: serverConfig.cwd,
      command:
        provider?.installed === true
          ? resolveOnboardingProviderLoginCommand(provider, serverConfig.settings, os)
          : resolveOnboardingProviderInstallCommand(driver, os),
      keybindings: serverConfig.keybindings,
    });
  };

  return (
    <>
      <SetupStepHeading title="Who should edit with you?">
        Use the AI plan you already pay for. You can switch at any time in Settings.
      </SetupStepHeading>
      <div className="mt-5 space-y-2" role="list" aria-label="Assistants">
        {chatGptAllowed && serverConfig !== null ? (
          <div role="listitem">
            <CodexSetupSection
              presentation="onboarding"
              editorWording
              environmentId={environmentId}
              instanceId={codexInstanceId}
              provider={codex}
              mode={codexMode}
              displayName="ChatGPT"
              enabled={codex?.enabled ?? true}
              onModeChange={(setupMode) => enable(CODEX, codexInstanceId, { setupMode })}
            />
          </div>
        ) : null}
        {claudeAllowed ? (
          <div role="listitem">
            <ClaudeCard
              provider={claude}
              signingIn={terminal?.driver === "claudeAgent"}
              tried={claudeTried}
              canSignIn={serverConfig !== null && canOperateTerminal}
              onSignIn={() => {
                setClaudeTried(false);
                openSignIn("claudeAgent", claude);
              }}
            />
          </div>
        ) : null}
      </div>

      <Collapsible className="mt-3">
        <CollapsibleTrigger className="group flex min-h-7 items-center gap-1 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronRightIcon aria-hidden className="size-3.5 group-data-panel-open:rotate-90" />
          Advanced: use a command-line agent you've already set up
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="mt-2 space-y-1.5">
            {chatGptAllowed ? (
              <>
                <AgentCard
                  driver="codex"
                  provider={codex}
                  terminalOpen={terminal?.driver === "codex"}
                  terminalAvailable={serverConfig !== null && canOperateTerminal}
                  onOpenTerminal={() => openSignIn("codex", codex)}
                />
                {codexCliChosen ? null : (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    onClick={() => enable(CODEX, codexInstanceId, { setupMode: "existing" })}
                  >
                    Use existing CLI
                  </Button>
                )}
              </>
            ) : null}
            {claudeAllowed ? (
              <AgentCard
                driver="claudeAgent"
                provider={claude}
                terminalOpen={terminal?.driver === "claudeAgent"}
                terminalAvailable={serverConfig !== null && canOperateTerminal}
                onOpenTerminal={() => openSignIn("claudeAgent", claude)}
              />
            ) : null}
          </div>
        </CollapsiblePanel>
      </Collapsible>

      {terminal !== null ? (
        <AgentInstallTerminal
          key={`${terminal.providerInstanceId}:${terminal.driver}`}
          session={terminal}
          onClose={() => {
            if (terminal.driver === "claudeAgent") setClaudeTried(true);
            setTerminal(null);
            void refreshProviders({ environmentId, input: {} });
          }}
        />
      ) : null}

      <div className="mt-6 flex items-center justify-between gap-3">
        <Button variant="ghost" onClick={props.onBack}>
          Back
        </Button>
        {anyReady ? (
          <Button onClick={props.onContinue}>
            Continue
            <ArrowRightIcon />
          </Button>
        ) : (
          <Button variant="outline" onClick={props.onContinue}>
            Skip for now
          </Button>
        )}
      </div>
    </>
  );
}

/** Claude, in the ChatGPT card's shape: sign in once in the browser, then Ready. */
function ClaudeCard(props: {
  readonly provider: ServerProvider | undefined;
  readonly signingIn: boolean;
  readonly tried: boolean;
  readonly canSignIn: boolean;
  readonly onSignIn: () => void;
}) {
  const state = getOnboardingProviderState(props.provider);
  const description =
    state === "ready"
      ? "Signed in."
      : state === "checking"
        ? "Checking..."
        : props.signingIn
          ? "Finish signing in in your browser."
          : props.tried
            ? "Sign-in didn't finish. Try again."
            : state === "attention"
              ? getProviderSummary(props.provider).headline
              : "Sign in once in your browser.";
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background px-4 py-4">
      <ProviderInstanceIcon driverKind={CLAUDE} displayName="Claude" iconClassName="size-5" />
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-medium">Claude</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground" role="status">
          {description}
        </p>
      </div>
      {state === "ready" ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success-foreground">
          <CheckIcon aria-hidden className="size-3.5" />
          Ready
        </span>
      ) : state === "checking" ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={props.signingIn || !props.canSignIn}
          onClick={props.onSignIn}
        >
          {props.signingIn ? <Spinner aria-hidden /> : null}
          {props.tried ? "Try again" : "Continue with Claude"}
        </Button>
      )}
    </div>
  );
}
