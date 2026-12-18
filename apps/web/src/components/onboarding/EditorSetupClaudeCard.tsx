// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Set-up's Claude card (S7V-147): "Continue with Claude" signs in through the browser, like
 * ChatGPT's card. Claude has no managed sign-in, so the card runs the Claude app's own sign-in
 * (or its installer first) in a terminal the editor never sees, and shows plain states. The only
 * thing it ever asks for is the code the browser shows when it can't hand the sign-in back.
 */
import { useAtomValue } from "@effect/atom-react";
import { terminalOutputText } from "@t3tools/client-runtime/state/terminal";
import {
  AuthTerminalOperateScope,
  type EnvironmentId,
  ProviderDriverKind,
  type ServerConfig,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  type ClaudeRun,
  claudeRunFor,
  claudeSubscriptionLogin,
  codePromptCount,
  hiddenRunEnded,
  hiddenRunInput,
  pastedCodeInput,
  plainRunText,
} from "../../onboarding/claudeSignIn.logic";
import {
  getOnboardingProviderState,
  resolveOnboardingProviderInstallCommand,
  resolveOnboardingProviderLoginCommand,
  selectOnboardingProvidersByDriver,
} from "../../onboarding/providerReadiness.logic";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { attachedTerminalSessionAtom } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { randomUUID } from "../../lib/utils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";

const CLAUDE = ProviderDriverKind.make("claudeAgent");
/** The hidden sign-in's terminals belong to no chat; this id keeps them apart from any. */
const SIGN_IN_THREAD_ID = ThreadId.make("editor-setup-claude-sign-in");

type Phase =
  | { readonly _tag: "idle" }
  /** The command is on its way into a new hidden terminal; `attached` once it's typed. */
  | {
      readonly _tag: "running";
      readonly run: ClaudeRun;
      readonly terminalId: string;
      readonly attached: boolean;
      readonly codesSent: number;
    }
  | { readonly _tag: "finishing"; readonly run: ClaudeRun }
  | { readonly _tag: "failed"; readonly run: ClaudeRun | "start"; readonly details: string };

const FAILED: Record<ClaudeRun | "start", string> = {
  install: "Claude couldn't be installed. Try again.",
  signIn: "Sign-in didn't finish. Try again.",
  start: "Couldn't start the sign-in. Try again.",
};

export function ClaudeCard(props: {
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider | undefined;
  readonly serverConfig: ServerConfig | null;
  readonly canSignIn: boolean;
  /** Turns Claude on before its first sign-in, when it is listed but switched off. */
  readonly onEnable: () => void;
}) {
  const { environmentId, provider, serverConfig } = props;
  const openTerminal = useAtomCommand(terminalEnvironment.open, { reportFailure: false });
  const writeTerminal = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const closeTerminal = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [phase, setPhase] = useState<Phase>({ _tag: "idle" });
  const [code, setCode] = useState("");
  const started = useRef(false);
  // The terminal to close if the editor leaves the step mid-run.
  const openTerminalId = useRef<string | null>(null);

  const attachInput =
    phase._tag === "running" && phase.attached && serverConfig !== null
      ? {
          threadId: SIGN_IN_THREAD_ID,
          terminalId: phase.terminalId,
          cwd: serverConfig.cwd,
          ...(provider === undefined ? {} : { providerInstanceId: provider.instanceId }),
        }
      : null;
  const session = useAtomValue(attachedTerminalSessionAtom(environmentId, attachInput));
  const output = attachInput === null ? "" : terminalOutputText(session.output);

  const close = (terminalId: string) => {
    if (openTerminalId.current === terminalId) openTerminalId.current = null;
    if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) return;
    void closeTerminal({
      environmentId,
      input: { threadId: SIGN_IN_THREAD_ID, terminalId, deleteHistory: true },
    });
  };

  const start = async (run: ClaudeRun) => {
    if (serverConfig === null || !readEnvironmentScope(environmentId, AuthTerminalOperateScope)) {
      setPhase({ _tag: "failed", run: "start", details: "" });
      return;
    }
    const os = serverConfig.environment.platform.os;
    const command =
      run === "signIn" && provider !== undefined
        ? claudeSubscriptionLogin(
            resolveOnboardingProviderLoginCommand(provider, serverConfig.settings, os),
          )
        : resolveOnboardingProviderInstallCommand("claudeAgent", os);
    const terminalId = `editor-setup-claude-${randomUUID()}`;
    started.current = false;
    setCode("");
    setPhase({ _tag: "running", run, terminalId, attached: false, codesSent: 0 });
    const opened = await openTerminal({
      environmentId,
      input: {
        threadId: SIGN_IN_THREAD_ID,
        terminalId,
        cwd: serverConfig.cwd,
        ...(provider === undefined ? {} : { providerInstanceId: provider.instanceId }),
      },
    });
    if (opened._tag !== "Success") {
      setPhase({ _tag: "failed", run: "start", details: "" });
      return;
    }
    openTerminalId.current = terminalId;
    const wrote = await writeTerminal({
      environmentId,
      input: { threadId: SIGN_IN_THREAD_ID, terminalId, data: hiddenRunInput(command) },
    });
    if (wrote._tag !== "Success") {
      close(terminalId);
      setPhase({ _tag: "failed", run: "start", details: "" });
      return;
    }
    setPhase((current) =>
      current._tag === "running" && current.terminalId === terminalId
        ? { ...current, attached: true }
        : current,
    );
  };

  /** The hidden shell ended: read Claude's status again and say how it went. */
  const finish = async (run: ClaudeRun, terminalId: string, details: string) => {
    close(terminalId);
    setPhase({ _tag: "finishing", run });
    await refreshProviders({ environmentId, input: {} });
    const now = selectOnboardingProvidersByDriver(
      appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)),
    ).get(CLAUDE);
    if (getOnboardingProviderState(now) === "ready") {
      setPhase({ _tag: "idle" });
    } else if (run === "install" && now?.installed === true) {
      await start("signIn");
    } else {
      setPhase({ _tag: "failed", run, details });
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches the hidden terminal's process and reacts when it ends
  useEffect(() => {
    if (phase._tag !== "running" || !phase.attached) return;
    if (session.status === "running" || session.status === "starting") started.current = true;
    if (hiddenRunEnded(session.status, started.current)) {
      void finish(phase.run, phase.terminalId, plainRunText(output));
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Only a status change can end the run; output and phase are read as they are then.
  }, [session.status]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes a sign-in still running in a hidden terminal when the card goes away
  useEffect(
    () => () => {
      if (openTerminalId.current !== null) close(openTerminalId.current);
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Runs once on unmount; the ref holds the terminal open at that time.
    [],
  );

  const state = getOnboardingProviderState(provider);
  const ready = state === "ready";
  const running = phase._tag === "running" || phase._tag === "finishing";
  const waitingForCode = phase._tag === "running" && codePromptCount(output) > phase.codesSent;
  const details =
    phase._tag === "running" ? plainRunText(output) : phase._tag === "failed" ? phase.details : "";

  const description = ready
    ? "Signed in."
    : !props.canSignIn
      ? "This connection can't sign in to Claude."
      : phase._tag === "running" && phase.run === "install"
        ? "Installing Claude… this takes about a minute."
        : waitingForCode
          ? "Your browser shows a code. Paste it here to finish signing in."
          : phase._tag === "running"
            ? "Opening your browser to sign in to Claude…"
            : phase._tag === "finishing"
              ? "Checking your sign-in…"
              : phase._tag === "failed"
                ? FAILED[phase.run]
                : state === "checking"
                  ? "Checking..."
                  : "Sign in once in your browser.";

  const sendCode = () => {
    if (phase._tag !== "running" || code.trim().length === 0) return;
    void writeTerminal({
      environmentId,
      input: {
        threadId: SIGN_IN_THREAD_ID,
        terminalId: phase.terminalId,
        data: pastedCodeInput(code),
      },
    });
    setCode("");
    setPhase({ ...phase, codesSent: codePromptCount(output) });
  };

  return (
    <div className="rounded-lg border border-border bg-background px-4 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <ProviderInstanceIcon driverKind={CLAUDE} displayName="Claude" iconClassName="size-5" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium">Claude</h3>
          <p
            className="mt-0.5 flex items-center gap-1.5 text-xs leading-relaxed text-muted-foreground"
            role="status"
          >
            {running && !ready && !waitingForCode ? <Spinner aria-hidden /> : null}
            {description}
          </p>
        </div>
        {ready ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success-foreground">
            <CheckIcon aria-hidden className="size-3.5" />
            Ready
          </span>
        ) : phase._tag === "running" ? (
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() => {
              close(phase.terminalId);
              setPhase({ _tag: "idle" });
            }}
          >
            Cancel
          </Button>
        ) : phase._tag === "finishing" || (state === "checking" && phase._tag === "idle") ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={!props.canSignIn}
            onClick={() => {
              if (provider !== undefined && !provider.enabled) props.onEnable();
              void start(claudeRunFor(provider));
            }}
          >
            {phase._tag === "failed" ? "Try again" : "Continue with Claude"}
          </Button>
        )}
      </div>
      {waitingForCode && !ready ? (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            sendCode();
          }}
        >
          <Input
            aria-label="Code from your browser"
            placeholder="Paste the code"
            value={code}
            autoFocus
            onValueChange={setCode}
          />
          <Button type="submit" size="sm" disabled={code.trim().length === 0}>
            Finish sign-in
          </Button>
        </form>
      ) : null}
      {details.length > 0 && !ready ? (
        <Collapsible className="mt-2">
          <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <ChevronRightIcon aria-hidden className="size-3 group-data-panel-open:rotate-90" />
            Show details
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <pre
              aria-label="Sign-in details"
              className="mt-2 max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-2xs whitespace-pre-wrap text-muted-foreground"
            >
              {details}
            </pre>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </div>
  );
}
