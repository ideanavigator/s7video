// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * s7video's own set-up (S7V-147, PRD-005 §5.1): Welcome, Assistant, Library and First video, in
 * the same dialog frame as T3 Code's wizard. It never mentions computers, coding agents or code
 * folders: this Mac is already connected, the speech model waits until captions need it
 * (S7V-105), and T3 Code's wizard stays for other computers and the Developer setting.
 */
import type { EditorRole } from "@t3tools/contracts";
import { BRAND } from "@t3tools/shared/brand";
import { ArrowRightIcon, CheckIcon, MessageSquareIcon, PlayIcon, ScissorsIcon } from "lucide-react";
import { useRef, useState } from "react";

import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import { completeOnboarding } from "../../onboarding/firstRun";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "../ui/wizard";
import { AssistantStep } from "./EditorSetupAssistantStep";
import { type SetupLibrary, SetupStepHeading } from "./EditorSetupParts";
import { FirstVideoStep } from "./EditorSetupFirstVideoStep";
import { LibraryStep } from "./EditorSetupLibraryStep";

export const EDITOR_SETUP_STEPS = ["Welcome", "Assistant", "Library", "First video"] as const;

const ROLES: ReadonlyArray<{ readonly value: EditorRole; readonly label: string }> = [
  { value: "editor", label: "Editor" },
  { value: "marketer", label: "Marketer" },
  { value: "creative-team", label: "Creative team" },
  { value: "developer", label: "Developer" },
];

export function EditorSetupWizard(props: {
  /** Back from the browser's ChatGPT sign-in: open on the Assistant step. */
  readonly resumeAtAssistant: boolean;
  readonly onDone: () => void | Promise<void>;
}) {
  const environmentId = usePrimaryEnvironmentId();
  const [step, setStep] = useState(props.resumeAtAssistant ? 1 : 0);
  const [library, setLibrary] = useState<SetupLibrary | null>(null);
  // Library and First video lock the dialog while they create something.
  const [busy, setBusy] = useState(false);
  const finishing = useRef<Promise<boolean> | null>(null);

  /** Records that set-up is done, closed or finished, so it never opens by itself again. */
  const finish = () => {
    if (finishing.current !== null) return finishing.current;
    const done = completeOnboarding()
      .then(async () => {
        const developer = getClientSettings().editorRole === "developer";
        await props.onDone();
        // Picking Developer brings T3 Code's tools back once set-up is over (AC-10). Set-up is
        // closed first, so the route never shows T3 Code's own wizard on the way out.
        if (developer) await updateClientSettings({ showDeveloperSettings: true });
        return true;
      })
      .catch(() => {
        toastManager.add({
          type: "error",
          title: "Couldn't finish set-up",
          description: "Your settings couldn't be saved. Try again.",
        });
        return false;
      })
      .finally(() => {
        finishing.current = null;
      });
    finishing.current = done;
    return done;
  };

  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(_, event) => {
        event.cancel();
        if (event.reason === "close-press" && !busy) void finish();
      }}
    >
      <WizardPopup size="wide" bottomStickOnMobile={false} closeTooltip="Close set-up">
        <WizardHeader title={`Set up ${BRAND.app.productName}`}>
          <WizardSteps
            steps={EDITOR_SETUP_STEPS}
            currentStep={step}
            isStepDisabled={(index) => busy || index >= step}
            onStepChange={(index) => {
              if (!busy && index < step) setStep(index);
            }}
          />
        </WizardHeader>
        <WizardPanel>
          {step === 0 ? (
            <WelcomeStep onContinue={() => setStep(1)} />
          ) : environmentId === null ? (
            <div className="flex min-h-40 items-center justify-center" role="status">
              <Spinner aria-label="Getting ready" />
            </div>
          ) : step === 1 ? (
            <AssistantStep
              environmentId={environmentId}
              onBack={() => setStep(0)}
              onContinue={() => setStep(2)}
            />
          ) : step === 2 ? (
            <LibraryStep
              environmentId={environmentId}
              library={library}
              onBusyChange={setBusy}
              onBack={() => setStep(1)}
              onCreated={(made) => {
                setLibrary(made);
                setStep(3);
              }}
              onSkip={() => setStep(3)}
            />
          ) : (
            <FirstVideoStep
              environmentId={environmentId}
              library={library}
              onBusyChange={setBusy}
              onBack={() => setStep(2)}
              onChatOpened={() => void finish()}
            />
          )}
        </WizardPanel>
      </WizardPopup>
    </Dialog>
  );
}

const TILES = [
  {
    icon: MessageSquareIcon,
    title: "You say it",
    body: "“Cut the pauses and add captions in our brand font.”",
  },
  {
    icon: ScissorsIcon,
    title: "It cuts",
    body: "The edit lands on the timeline as a new version you can undo.",
  },
  {
    icon: PlayIcon,
    title: "You watch",
    body: "Play it, comment on a frame, ask for another pass.",
  },
] as const;

function WelcomeStep(props: { readonly onContinue: () => void }) {
  const role = useClientSettings((settings) => settings.editorRole);
  return (
    <>
      <SetupStepHeading title="Edit video by talking to it">
        Tell {BRAND.app.productName} what you want in plain words. It makes the cut on your
        timeline, and you watch the result straight away. Hand the edit on to Premiere, Resolve or
        Final Cut when you're ready.
      </SetupStepHeading>
      <ol className="mt-5 grid grid-cols-[1fr_auto_1fr_auto_1fr] items-stretch gap-2">
        {TILES.map((tile, index) => (
          <li key={tile.title} className="contents">
            {index > 0 ? (
              <ArrowRightIcon aria-hidden className="size-4 self-center text-muted-foreground" />
            ) : null}
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-3">
              <span className="flex h-16 items-center justify-center rounded-md bg-primary/10 text-primary">
                <tile.icon aria-hidden className="size-6" />
              </span>
              <span className="text-sm font-medium text-foreground">{tile.title}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{tile.body}</span>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5">
        <p id="editor-setup-role" className="text-sm font-medium text-foreground">
          What best describes you?{" "}
          <span className="font-normal text-muted-foreground">Optional</span>
        </p>
        {/* One Tab stop, arrow keys between the chips, and a picked chip can be un-picked. */}
        <ToggleGroup
          aria-labelledby="editor-setup-role"
          className="mt-2"
          variant="choice"
          size="sm"
          value={role === null ? [] : [role]}
          onValueChange={(values) =>
            void updateClientSettings({
              editorRole: ROLES.find((r) => r.value === values[0])?.value ?? null,
            })
          }
        >
          {ROLES.map((option) => (
            <Toggle
              key={option.value}
              value={option.value}
              // Base UI's mark for the item that starts as the group's Tab stop, as its Tabs use.
              data-composite-item-active={role === option.value ? "" : undefined}
            >
              {role === option.value ? <CheckIcon aria-hidden /> : null}
              {option.label}
            </Toggle>
          ))}
        </ToggleGroup>
        {role === "developer" ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Also turns on the coding tools. You can turn them off in Settings → Developer.
          </p>
        ) : null}
      </div>
      <div className="mt-6 flex flex-col-reverse gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          Takes about 2 minutes. Nothing leaves your Mac unless you say so.
        </p>
        <Button autoFocus className="self-end" onClick={props.onContinue}>
          Get started
          <ArrowRightIcon />
        </Button>
      </div>
    </>
  );
}
