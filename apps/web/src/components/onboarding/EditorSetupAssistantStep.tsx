// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Set-up's Assistant step (S7V-147): ChatGPT or Claude, each signed in through the browser.
 * ChatGPT uses the managed Codex sign-in (`CodexSetupSection`); Claude's card runs the Claude
 * app's own sign-in out of sight (`EditorSetupClaudeCard`). Command-line agents stay under
 * Advanced, with T3 Code's set-up terminal.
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
import { ArrowRightIcon, ChevronRightIcon } from "lucide-react";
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
import { CodexSetupSection } from "../settings/CodexSetupSection";
import { readCodexSetupMode } from "../settings/CodexSetupSection.logic";
import { buildProviderInstanceUpdatePatch } from "../settings/SettingsPanels.logic";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ClaudeCard } from "./EditorSetupClaudeCard";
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
  // Advanced only: T3 Code's set-up terminal for a command-line agent.
  const [terminal, setTerminal] = useState<AgentTerminalSession | null>(null);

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

  /**
   * When a card turns Ready, the button that had focus (its Cancel) goes away; Continue, which
   * appears at the same time, takes focus rather than leaving it on the page.
   */
  const focusContinueIfLost = (button: HTMLButtonElement | null) => {
    if (button === null) return;
    if (document.activeElement === null || document.activeElement === document.body) button.focus();
  };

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

  /** Advanced: the sign-in (or install) command, ready in T3 Code's set-up terminal. */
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
      <SetupStepHeading title="Who should edit with you?" focusOnOpen>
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
              environmentId={environmentId}
              provider={claude}
              serverConfig={serverConfig}
              canSignIn={serverConfig !== null && canOperateTerminal}
              onEnable={() =>
                enable(CLAUDE, claude?.instanceId ?? defaultInstanceIdForDriver(CLAUDE))
              }
            />
          </div>
        ) : null}
      </div>

      <Collapsible className="mt-3">
        <CollapsibleTrigger className="group -mx-1.5 flex min-h-7 items-center gap-1 rounded-sm px-1.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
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
                  action={
                    codexCliChosen ? null : (
                      <Button
                        size="sm"
                        variant="ghost-muted"
                        onClick={() => enable(CODEX, codexInstanceId, { setupMode: "existing" })}
                      >
                        Use existing CLI
                      </Button>
                    )
                  }
                />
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
          <Button ref={focusContinueIfLost} onClick={props.onContinue}>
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
