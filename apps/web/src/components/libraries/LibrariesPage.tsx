// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The Libraries page (S7V-151): `LibrariesView` wired to this Mac's server. Libraries live beside
// the projects root (ADR-009), so the page reads the primary environment only.
import {
  deriveLogicalProjectKeyFromSettings,
  derivePhysicalProjectKey,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentId,
  LibraryAddFilesResult,
  LibraryId,
  LibraryItem,
  ProjectId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { isElectron } from "../../env";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { buildPhysicalToLogicalProjectKeyMap } from "../../sidebarProjectGrouping";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { libraryEnvironment, useLibraries, useLibrary } from "../../state/libraries";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { explanationOf } from "../editor/mediaErrorExplanation";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { LibrariesView, type LibrariesActions, type LinkedProject } from "./LibrariesView";
import { LibraryItemUrlContext } from "./libraryItemUrl";

/** Each project's page key, as the sidebar groups projects (see `useProjectPageKey`). */
function useLinkedProjects(environmentId: EnvironmentId | null) {
  const projects = useProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const keys = buildPhysicalToLogicalProjectKeyMap({
    projects,
    settings,
    primaryEnvironmentId: environmentId,
  });
  const byId = new Map<ProjectId, LinkedProject & { readonly key: string }>();
  for (const project of projects) {
    if (project.environmentId !== environmentId) continue;
    byId.set(project.id, {
      id: project.id,
      name: project.title,
      colour: project.colour,
      key:
        keys.get(derivePhysicalProjectKey(project)) ??
        deriveLogicalProjectKeyFromSettings(project, settings),
    });
  }
  return byId;
}

const fail = (title: string, result: Parameters<typeof explanationOf>[0]) => {
  toastManager.add({ type: "error", title, description: explanationOf(result) });
  return false;
};

export function LibrariesPage(props: { readonly libraryId: LibraryId | null }) {
  const environmentId = usePrimaryEnvironmentId();
  const navigate = useNavigate();
  const list = useLibraries(environmentId);
  const listed = list._tag === "ready" ? list.libraries : [];
  const chosenId = props.libraryId ?? (listed.length > 0 ? (listed[0]?.id ?? null) : null);
  const chosen = useLibrary(environmentId, chosenId);
  const projects = useLinkedProjects(environmentId);

  const create = useAtomCommand(libraryEnvironment.create, { reportFailure: false });
  const rename = useAtomCommand(libraryEnvironment.rename, { reportFailure: false });
  const setColour = useAtomCommand(libraryEnvironment.setColour, { reportFailure: false });
  const remove = useAtomCommand(libraryEnvironment.delete, { reportFailure: false });
  const locate = useAtomCommand(libraryEnvironment.locate, { reportFailure: false });
  const addFiles = useAtomCommand(libraryEnvironment.addFiles, { reportFailure: false });
  const setBrandColours = useAtomCommand(libraryEnvironment.setBrandColours, {
    reportFailure: false,
  });
  const renameItem = useAtomCommand(libraryEnvironment.renameItem, { reportFailure: false });
  const removeItem = useAtomCommand(libraryEnvironment.removeItem, { reportFailure: false });
  const relink = useAtomCommand(libraryEnvironment.relink, { reportFailure: false });
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });

  const choose = (id: LibraryId) =>
    void navigate({ to: "/libraries/$libraryId", params: { libraryId: id } });

  const actions: LibrariesActions = {
    choose,
    create: async ({ name, colour }) => {
      if (environmentId === null) return false;
      const result = await create({
        environmentId,
        input: { name, ...(colour === null ? {} : { colour }) },
      });
      if (result._tag === "Failure") return fail("Couldn't make the library", result);
      choose(result.value.id);
      return true;
    },
    rename: async (id, name) => {
      if (environmentId === null) return false;
      const result = await rename({ environmentId, input: { id, name } });
      return result._tag === "Failure" ? fail("Couldn't rename the library", result) : true;
    },
    setColour: async (id, colour) => {
      if (environmentId === null) return false;
      const result = await setColour({ environmentId, input: { id, colour } });
      return result._tag === "Failure" ? fail("Couldn't change the colour", result) : true;
    },
    delete: async (id) => {
      if (environmentId === null) return false;
      const result = await remove({ environmentId, input: { id, confirm: true } });
      if (result._tag === "Failure") return fail("Couldn't delete the library", result);
      void navigate({ to: "/libraries" });
      return true;
    },
    showInFinder: (id, item) => {
      if (environmentId === null) return;
      void (async () => {
        const located = await locate({
          environmentId,
          input: { id, ...(item === undefined ? {} : { itemId: item.id }) },
        });
        if (located._tag === "Failure") {
          fail("Couldn't show it in Finder", located);
          return;
        }
        const shown = await openInEditor({
          environmentId,
          input: { cwd: located.value.path, editor: "file-manager", reveal: item !== undefined },
        });
        if (shown._tag === "Failure") {
          toastManager.add({ type: "error", title: "Couldn't show it in Finder" });
        }
      })();
    },
    pathsOf: (files) => {
      const getPath = window.desktopBridge?.getPathForFile;
      if (getPath === undefined) return null;
      return files.map((file) => getPath(file)).filter((path) => path !== "");
    },
    pick: async (multiple) => (await window.desktopBridge?.pickLibraryFiles({ multiple })) ?? [],
    addFiles: async (id, paths, onProgress): Promise<LibraryAddFilesResult | null> => {
      if (environmentId === null) return null;
      const result = await addFiles({
        environmentId,
        input: { id, paths, onProgress },
      });
      if (result._tag === "Failure") {
        fail("Couldn't add the files", result);
        return null;
      }
      return result.value;
    },
    setBrandColours: async (id, colours) => {
      if (environmentId === null) return false;
      const result = await setBrandColours({ environmentId, input: { id, colours: [...colours] } });
      return result._tag === "Failure" ? fail("Couldn't save the brand colours", result) : true;
    },
    copyColour: (hex) => {
      void writeTextToClipboard(hex).then(
        () => toastManager.add({ type: "success", title: `Copied ${hex}` }),
        () => toastManager.add({ type: "error", title: `Couldn't copy ${hex}` }),
      );
    },
    renameItem: async (id, item: LibraryItem, name) => {
      if (environmentId === null) return false;
      const result = await renameItem({ environmentId, input: { id, itemId: item.id, name } });
      return result._tag === "Failure" ? fail(`Couldn't rename ${item.name}`, result) : true;
    },
    removeItem: async (id, item) => {
      if (environmentId === null) return false;
      const result = await removeItem({ environmentId, input: { id, itemId: item.id } });
      return result._tag === "Failure" ? fail(`Couldn't remove ${item.name}`, result) : true;
    },
    relink: async (id, item, path) => {
      if (environmentId === null) return false;
      const result = await relink({ environmentId, input: { id, itemId: item.id, path } });
      if (result._tag === "Failure") return fail(`Couldn't find ${item.name}`, result);
      toastManager.add({ type: "success", title: `Found ${item.name}` });
      return true;
    },
    openProject: (id) => {
      const project = projects.get(id);
      if (project === undefined) return;
      void navigate({ to: "/projects/$projectKey", params: { projectKey: project.key } });
    },
    refuseBrowserDrop: () =>
      toastManager.add({
        type: "info",
        title: "Use the desktop app to add files to a library",
        description: "A web browser can't hand the app a file's place on your Mac.",
      }),
    offerUndo: (title, undo) => {
      const id = toastManager.add({
        type: "success",
        title,
        actionProps: {
          children: "Undo",
          onClick: () => {
            toastManager.close(id);
            undo();
          },
        },
      });
    },
  };

  const contentArea = workspaceAreaProps("home", 1, "Libraries");
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <LibraryItemUrlContext value={{ environmentId }}>
        <LibrariesView
          list={list}
          chosenId={chosenId}
          chosen={chosen}
          projects={projects}
          canAddFiles={window.desktopBridge !== undefined}
          actions={actions}
        />
      </LibraryItemUrlContext>
    </SidebarInset>
  );
}
