// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Footage by path (S7V-149): only the desktop app can hand the server a file's path, so picking
// and dropping footage are offered there alone. One object, so tests can stand in for the app.
export const footagePicking = {
  available: (): boolean => window.desktopBridge !== undefined,
  pick: async (): Promise<ReadonlyArray<string>> =>
    (await window.desktopBridge?.pickMediaFiles({ multiple: true })) ?? [],
  pathOf: (file: File): string => window.desktopBridge?.getPathForFile(file) ?? "",
};
