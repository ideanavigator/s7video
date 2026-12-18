// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// Opens the New video project dialog (S7V-149) from the sidebar, the Projects page, the command
// palette and anything that asks the palette to add a project while the editor shell is on.
import { create } from "zustand";

export const useNewVideoProjectDialogStore = create<{ readonly open: boolean }>(() => ({
  open: false,
}));

export function openNewVideoProjectDialog(): void {
  useNewVideoProjectDialogStore.setState({ open: true });
}

export function closeNewVideoProjectDialog(): void {
  useNewVideoProjectDialogStore.setState({ open: false });
}
