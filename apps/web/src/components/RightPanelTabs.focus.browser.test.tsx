// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * S7V-123 (A3): a press on the right panel's tab strip above the Editor does not take the Editor's
 * keys. The real tab strip and chat shortcuts, with a stand-in Editor that owns its keys.
 */
import { useEffect, useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { EDITOR_KEYS_FOCUS_EVENT } from "~/lib/editorKeys";
import { act, render } from "../../test/render";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { useChatShortcuts } from "./chat/useChatShortcuts";
import { RightPanelTabs, type RightPanelTabsProps } from "./RightPanelTabs";
import type { RightPanelSurface } from "../rightPanelStore";

const shortcutContext = {
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  isWeb: true,
  isDesktop: false,
  modelPickerOpen: false,
};

/** The chat's type-to-focus, with a composer that records what it is given. */
function Chat(props: { readonly typed: string[] }) {
  useChatShortcuts({
    enabled: true,
    keybindings: [],
    scriptKeybindings: [],
    getShortcutContext: () => shortcutContext,
    threadFindActive: false,
    composerRef: {
      current: {
        insertTextAtEnd: (key: string) => {
          props.typed.push(key);
          return true;
        },
      } as Partial<ChatComposerHandle> as ChatComposerHandle,
    },
    branchToolbarRef: { current: null },
    closeThreadFind: () => {},
    commands: {},
    fallback: () => undefined,
  });
  return null;
}

/**
 * Stands in for the Editor: a region that owns its keys, with a note while a comment is written
 * and a timeline that splits on S otherwise. Esc leaves comment mode; C starts it. Like the real
 * panel, it takes the hand-back event by focusing the note or the timeline.
 */
function Editor(props: { readonly splits: string[]; readonly commenting?: boolean }) {
  const [commenting, setCommenting] = useState(props.commenting === true);
  const root = useRef<HTMLDivElement | null>(null);
  const note = useRef<HTMLTextAreaElement | null>(null);
  const timeline = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const take = (event: Event) => {
      event.preventDefault();
      (commenting ? note.current : timeline.current)?.focus();
    };
    element.addEventListener(EDITOR_KEYS_FOCUS_EVENT, take);
    return () => element.removeEventListener(EDITOR_KEYS_FOCUS_EVENT, take);
  }, [commenting]);
  return (
    <div
      ref={root}
      data-editor-keys
      onKeyDown={(event) => {
        if (event.key === "Escape") setCommenting(false);
        if (event.key === "c" && event.target === timeline.current) setCommenting(true);
      }}
    >
      {commenting ? <textarea ref={note} aria-label="Comment" autoFocus /> : null}
      <div
        ref={timeline}
        role="group"
        aria-label="Timeline tracks"
        tabIndex={-1}
        data-commenting={commenting}
        onKeyDown={(event) => {
          if (event.key === "s") props.splits.push("split");
        }}
      />
    </div>
  );
}

const editorSurface = { id: "editor", kind: "editor", projectId: "project-1" } as RightPanelSurface;
const diffSurface = { id: "diff", kind: "diff" } as RightPanelSurface;
const none = () => {};

const tabsProps = (children: RightPanelTabsProps["children"]): RightPanelTabsProps => ({
  mode: "inline",
  keybindings: [],
  getShortcutContext: () => ({ ...shortcutContext, rightPanelOpen: true }),
  surfaces: [editorSurface, diffSurface],
  environmentId: null,
  activeSurfaceId: editorSurface.id,
  pendingSurfaceIds: new Set(),
  previewSessions: {},
  desktopByTabId: {},
  terminalLabelsById: new Map(),
  onActivate: none,
  onCloseSurface: none,
  onCloseOtherSurfaces: none,
  onCloseSurfacesToRight: none,
  onCloseAllSurfaces: none,
  onCopyFilePath: none,
  onAddBrowser: none,
  onAddBrowserInProfile: none,
  onAddTerminal: none,
  onAddDiff: none,
  onAddFiles: none,
  onAddPullRequest: none,
  onAddPullRequests: none,
  onAddDevice: none,
  browserAvailable: false,
  terminalAvailable: false,
  diffAvailable: true,
  filesAvailable: false,
  pullRequestAvailable: false,
  pullRequestsAvailable: false,
  deviceAvailable: false,
  children,
});

const renderPanel = (
  props: { readonly typed: string[]; readonly splits: string[] },
  commenting = false,
) =>
  render(
    <div className="flex h-screen w-screen">
      <Chat typed={props.typed} />
      <div className="flex h-full w-[560px] flex-col">
        <RightPanelTabs {...tabsProps(<Editor splits={props.splits} commenting={commenting} />)} />
      </div>
    </div>,
    { router: false },
  );

/** A press on the tab strip's empty end, past the tabs and the add button. */
const pressEmptyStrip = async () => {
  const strip = document.querySelector<HTMLElement>("[data-right-panel-tab-list]")!;
  const box = strip.getBoundingClientRect();
  await page.elementLocator(strip).click({ position: { x: box.width - 12, y: box.height / 2 } });
};
const editorTab = () => page.getByRole("button", { name: "Editor", exact: true });
const note = () => page.getByRole("textbox", { name: "Comment" });
const timeline = () => document.querySelector<HTMLElement>("[aria-label='Timeline tracks']")!;

it("should keep the note's keys after a press on the tab strip's empty part", async () => {
  await page.viewport(1440, 900);
  const typed: string[] = [];
  await using _screen = await renderPanel({ typed, splits: [] }, true);
  await expect.element(note()).toHaveFocus();
  await pressEmptyStrip();
  await userEvent.keyboard("x");
  await expect.element(note()).toHaveValue("x");
  expect(typed).toEqual([]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => note().query()).toBeNull();
});

it("should keep the timeline's keys after a press on the tab strip's empty part", async () => {
  await page.viewport(1440, 900);
  const typed: string[] = [];
  const splits: string[] = [];
  await using _screen = await renderPanel({ typed, splits });
  await act(() => timeline().focus());
  await pressEmptyStrip();
  expect(document.activeElement).toBe(timeline());
  await userEvent.keyboard("s");
  expect(splits).toEqual(["split"]);
  expect(typed).toEqual([]);
});

it("should leave a press on the strip alone when the keys are not the Editor's", async () => {
  await page.viewport(1440, 900);
  const typed: string[] = [];
  await using _screen = await renderPanel({ typed, splits: [] });
  await pressEmptyStrip();
  expect(document.querySelector("[data-editor-keys]")?.contains(document.activeElement)).toBe(
    false,
  );
  // Upstream's rule: a letter typed outside a text box goes to the chat box.
  await userEvent.keyboard("a");
  expect(typed).toEqual(["a"]);
});

it("should hand the keys back to the Editor on a press of its own tab", async () => {
  await page.viewport(1180, 760);
  const typed: string[] = [];
  const splits: string[] = [];
  await using _screen = await renderPanel({ typed, splits });
  await editorTab().click();
  expect(document.activeElement).toBe(timeline());
  await userEvent.keyboard("c");
  await expect.element(note()).toBeInTheDocument();
  expect(typed).toEqual([]);
});

it("should still drag a tab to its new place while the Editor has the keys", async () => {
  await page.viewport(1440, 900);
  const moved = vi.fn();
  await using _screen = await render(
    <div className="flex h-screen w-[560px] flex-col">
      <RightPanelTabs {...tabsProps(<Editor splits={[]} />)} onMoveSurface={moved} />
    </div>,
    { router: false },
  );
  await act(() => timeline().focus());
  // From the Editor tab's padding, beside its label button: a press there is no control's, so the
  // strip keeps the Editor's keys. The drag is the pointer's, so it still starts and moves.
  const tab = document.querySelector<HTMLElement>("[data-active-tab=true]")!;
  const from = tab.getBoundingClientRect();
  const other = document.querySelector<HTMLElement>("[data-active-tab=false]")!;
  const to = other.getBoundingClientRect();
  const y = from.top + from.height / 2;
  const fire = (target: EventTarget, type: string, x: number) =>
    act(() => {
      const init = { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true };
      const event = type.startsWith("pointer")
        ? new PointerEvent(type, { ...init, pointerId: 1, isPrimary: true })
        : new MouseEvent(type, init);
      target.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(await fire(tab, "pointerdown", from.left + 2)).toBe(false);
  expect(await fire(tab, "mousedown", from.left + 2)).toBe(true);
  await fire(document, "pointermove", from.left + 12);
  await expect.poll(() => tab.className).toContain("z-10");
  await fire(document, "pointermove", to.left + to.width / 2);
  // Over the Diff tab, which makes room for it.
  await expect.poll(() => other.style.transform).not.toBe("");
  await fire(document, "pointerup", to.left + to.width / 2);
  // The drop lands: the Editor tab moves to the Diff tab's place.
  expect(moved).toHaveBeenCalledWith("editor", 1);
  expect(document.activeElement).toBe(timeline());
});

// S7V-104 AC-8: in the editor's shell, Close Editor is a 32 px target, inside the tab strip.
it.each([
  [1440, 900],
  [1180, 760],
] as const)("should give Close Editor a 32 px target at %ix%i", async (w, h) => {
  await page.viewport(w, h);
  await using _screen = await renderPanel({ typed: [], splits: [] });
  const close = page.getByRole("button", { name: "Close Editor" }).element();
  const box = close.getBoundingClientRect();
  expect(box.width).toBeGreaterThanOrEqual(32);
  expect(box.height).toBeGreaterThanOrEqual(32);
  const strip = document.querySelector<HTMLElement>("[data-right-panel-tab-list]")!;
  const room = strip.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(room.top - 0.5);
  expect(box.bottom).toBeLessThanOrEqual(room.bottom + 0.5);
});
