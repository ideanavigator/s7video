// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { createFileRoute } from "@tanstack/react-router";
import { SpeechModelSettingsPanel } from "../components/settings/EditorSettingsPanels";

export const Route = createFileRoute("/_chat/settings/speech-model")({
  component: SpeechModelSettingsPanel,
});
