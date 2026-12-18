// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { SentMediaStatusLine } from "./SentMediaStatus";

it("shows the clip's progress while it is added to Media", async () => {
  await using _screen = await render(
    <SentMediaStatusLine
      entry={{ attachmentId: "a-1", status: "importing", progress: 0.42 }}
      onRetry={() => {}}
    />,
  );
  await expect.element(page.getByRole("status")).toHaveTextContent("Adding to Media…42%");
  await expect
    .element(page.getByRole("progressbar", { name: "Adding to Media" }))
    .toHaveAttribute("aria-valuenow", "42");
});

it("says the clip is in Media once it is", async () => {
  await using _screen = await render(
    <SentMediaStatusLine
      entry={{ attachmentId: "a-1", status: "done", mediaId: "media-1" }}
      onRetry={() => {}}
    />,
  );
  await expect.element(page.getByRole("status")).toHaveTextContent("In Media");
});

it("explains a failure and tries again on request", async () => {
  const onRetry = vi.fn();
  await using _screen = await render(
    <SentMediaStatusLine
      entry={{
        attachmentId: "a-1",
        status: "failed",
        explanation: "s7video could not read this file as video or audio.",
      }}
      onRetry={onRetry}
    />,
  );
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Not added to Media. s7video could not read this file as video or audio.");
  await page.getByRole("button", { name: "Try again" }).click();
  expect(onRetry).toHaveBeenCalledOnce();
});
