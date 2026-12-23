// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * Settings for s7video's set-up (S7V-147): the role picked on its Welcome step, on the Editing
 * page, and a way to run set-up again, on General under Developer (S7V-103).
 */
import { EditorRole } from "@t3tools/contracts";
import { BRAND } from "@t3tools/shared/brand";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const NO_ROLE = "none";
const ROLE_LABELS: Record<EditorRole | typeof NO_ROLE, string> = {
  none: "Not set",
  editor: "Editor",
  marketer: "Marketer",
  "creative-team": "Creative team",
  developer: "Developer",
};
const isEditorRole = Schema.is(EditorRole);

/** "Your role", on the Editing page. */
export function YourRoleSettings() {
  const role = useClientSettings((settings) => settings.editorRole);
  if (!BRAND.features.editorShell) return null;
  return (
    <SettingsSection id="editing-role" title="About you">
      <SettingsRow
        {...searchableSetting("your-role")}
        description="Changes which example requests a new video shows first. Nothing else changes."
        control={
          <Select
            value={role ?? NO_ROLE}
            onValueChange={(value) =>
              void updateClientSettings({ editorRole: isEditorRole(value) ? value : null })
            }
          >
            <SelectTrigger size="sm" className="w-40" aria-label="Your role">
              <SelectValue>{ROLE_LABELS[role ?? NO_ROLE]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {(Object.keys(ROLE_LABELS) as Array<keyof typeof ROLE_LABELS>).map((value) => (
                <SelectItem hideIndicator key={value} value={value}>
                  {ROLE_LABELS[value]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}

/** "Run set-up again", on General, which the editor build shows under Developer. */
export function RunSetupAgainSettings() {
  const navigate = useNavigate();
  if (!BRAND.features.editorShell) return null;
  return (
    <SettingsSection id="setup" title="Set-up">
      <SettingsRow
        {...searchableSetting("run-setup-again")}
        description={`Open ${BRAND.app.productName}'s four-step set-up again. Your projects and libraries stay as they are.`}
        control={
          <Button
            size="sm"
            variant="outline"
            onClick={() => void navigate({ to: "/welcome", search: { setup: "editor" } })}
          >
            Run set-up again
          </Button>
        }
      />
    </SettingsSection>
  );
}
