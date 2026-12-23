// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * The editor build's own Settings pages (S7V-103): Editing, Speech model and Storage. They reuse
 * T3 Code's settings, worded for someone editing a video.
 */
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts";
import { BRAND } from "@t3tools/shared/brand";
import { CheckIcon, FolderOpenIcon } from "lucide-react";

import { useCanRevealFiles } from "../../editor/exportFiles";
import { isMacPlatform } from "../../lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { YourRoleSettings } from "./EditorSetupSettings";
import { NotificationSettings } from "./NotificationSettings";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { SpeechModelSettings } from "./SpeechModelSettings";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const TIME_FORMAT_LABELS = {
  locale: "Same as this computer",
  "12-hour": "12-hour",
  "24-hour": "24-hour",
} as const;

export function EditingSettingsPanel() {
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const modifier = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const sendOptions = [
    { value: "enter", label: "Enter" },
    { value: "mod-enter-multiline", label: `${modifier} + Enter for longer messages` },
    { value: "mod-enter", label: `${modifier} + Enter always` },
  ] as const;

  return (
    <SettingsPageContainer>
      <SettingsSection id="editing-chat" title="Chat">
        <NotificationSettings
          wording={{
            searchId: "editing-notifications",
            label: "Notifications",
            description: `Let me know when the assistant finishes, hits a problem or needs an answer from me. Works on this computer while ${BRAND.app.productName} is open.`,
          }}
        />
        <SettingsRow
          {...searchableSetting("editing-send-shortcut")}
          description="Choose whether Enter sends your message or starts a new line."
          resetAction={
            settings.sendShortcut !== DEFAULT_UNIFIED_SETTINGS.sendShortcut ? (
              <SettingResetButton
                label="send messages with"
                onClick={() =>
                  updateSettings({ sendShortcut: DEFAULT_UNIFIED_SETTINGS.sendShortcut })
                }
              />
            ) : null
          }
          control={
            <Select
              value={settings.sendShortcut}
              onValueChange={(value) => {
                const option = sendOptions.find((candidate) => candidate.value === value);
                if (option) updateSettings({ sendShortcut: option.value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto min-w-0 max-w-full"
                aria-label="Send messages with"
              >
                <SelectValue>
                  {sendOptions.find((option) => option.value === settings.sendShortcut)?.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {sendOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    <span className="flex items-center justify-between gap-4">
                      {option.label}
                      {settings.sendShortcut === option.value && <CheckIcon aria-hidden="true" />}
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          {...searchableSetting("editing-delete-confirmation")}
          description="Ask me first before a chat and its messages are deleted."
          resetAction={
            settings.confirmThreadDelete !== DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete ? (
              <SettingResetButton
                label="ask before deleting a chat"
                onClick={() =>
                  updateSettings({
                    confirmThreadDelete: DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.confirmThreadDelete}
              onCheckedChange={(checked) =>
                updateSettings({ confirmThreadDelete: Boolean(checked) })
              }
              aria-label="Ask before deleting a chat"
            />
          }
        />
        <SettingsRow
          {...searchableSetting("editing-time-format")}
          description="How times are shown in the chat."
          resetAction={
            settings.timestampFormat !== DEFAULT_UNIFIED_SETTINGS.timestampFormat ? (
              <SettingResetButton
                label="time format"
                onClick={() =>
                  updateSettings({ timestampFormat: DEFAULT_UNIFIED_SETTINGS.timestampFormat })
                }
              />
            ) : null
          }
          control={
            <Select
              value={settings.timestampFormat}
              onValueChange={(value) => {
                if (value === "locale" || value === "12-hour" || value === "24-hour") {
                  updateSettings({ timestampFormat: value });
                }
              }}
            >
              <SelectTrigger size="sm" className="w-full sm:w-48" aria-label="Time format">
                <SelectValue>{TIME_FORMAT_LABELS[settings.timestampFormat]}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {(["locale", "12-hour", "24-hour"] as const).map((format) => (
                  <SelectItem hideIndicator key={format} value={format}>
                    {TIME_FORMAT_LABELS[format]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>
      <YourRoleSettings />
    </SettingsPageContainer>
  );
}

export function SpeechModelSettingsPanel() {
  const environmentId = usePrimaryEnvironmentId();
  return (
    <SettingsPageContainer>
      <div id={searchableSetting("speech-model").id}>
        {environmentId === null ? null : <SpeechModelSettings environmentId={environmentId} />}
      </div>
    </SettingsPageContainer>
  );
}

export function StorageSettingsPanel() {
  const environmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const projectsFolder =
    environments.find((environment) => environment.environmentId === environmentId)?.serverConfig
      ?.newProjectsRoot ?? null;
  return (
    <SettingsPageContainer>
      <SettingsSection id="storage" title="Storage">
        <SettingsRow
          {...searchableSetting("storage-projects-folder")}
          description={projectsFolder ?? "Shown once this computer's video engine has started."}
          control={
            environmentId !== null && projectsFolder !== null ? (
              <ShowInFinderButton environmentId={environmentId} folder={projectsFolder} />
            ) : null
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function ShowInFinderButton({
  environmentId,
  folder,
}: {
  readonly environmentId: NonNullable<ReturnType<typeof usePrimaryEnvironmentId>>;
  readonly folder: string;
}) {
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const canReveal = useCanRevealFiles(environmentId) && window.desktopBridge !== undefined;
  if (!canReveal) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={async () => {
        const result = await openInEditor({
          environmentId,
          input: { cwd: folder, editor: "file-manager", reveal: true },
        });
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: "Couldn't show the folder in Finder" });
        }
      }}
    >
      <FolderOpenIcon />
      Show in Finder
    </Button>
  );
}
