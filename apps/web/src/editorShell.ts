// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Which shell the app shows (S7V-148): the editor's sidebar and chat header, or T3 Code's. The
// build's brand config turns the editor shell on; the Developer setting brings T3 Code's back.
import { BRAND } from "@t3tools/shared/brand";

import { useClientSettings } from "./hooks/useSettings";

export function useEditorShell(): boolean {
  const developerSettingOn = useClientSettings((settings) => settings.showDeveloperSettings);
  return BRAND.features.editorShell && !developerSettingOn;
}
