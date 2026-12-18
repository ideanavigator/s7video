// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { createFileRoute } from "@tanstack/react-router";
import { StorageSettingsPanel } from "../components/settings/EditorSettingsPanels";

export const Route = createFileRoute("/_chat/settings/folders")({
  component: StorageSettingsPanel,
});
