// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vite-plus/test";

import { titleNamesAttachment, videoThreadTitleText } from "./videoThreadTitle.ts";

const clip = "talking-head-01.webm";

describe("videoThreadTitleText", () => {
  it("leaves out a dropped clip's link and keeps the request", () => {
    expect(
      videoThreadTitleText(`[${clip}](t3-context://v1/file/clip) put my video on the timeline`, [
        clip,
      ]),
    ).toBe("put my video on the timeline");
  });

  it("leaves out image links and a name typed into the text", () => {
    expect(
      videoThreadTitleText(
        "![frame.png](t3-context://v1/image/frame) trim talking-head-01.webm to 30 s",
        [clip, "frame.png"],
      ),
    ).toBe("trim to 30 s");
  });

  it("keeps the label of a link that is not an attachment", () => {
    expect(
      videoThreadTitleText("follow up on [Intro cut](t3-context://v1/thread/abc) please", [clip]),
    ).toBe("follow up on Intro cut please");
  });

  it("keeps ordinary words that share letters with a clip's name", () => {
    expect(videoThreadTitleText("remove the mistakes from take.mp4", ["take.mp4"])).toBe(
      "remove the mistakes from",
    );
    expect(videoThreadTitleText("add music under the intro", ["music.mp3"])).toBe(
      "add music under the intro",
    );
  });

  it("is empty when the message is only the clip", () => {
    expect(videoThreadTitleText(`[${clip}](t3-context://v1/file/clip)`, [clip])).toBe("");
  });
});

describe("titleNamesAttachment", () => {
  it("finds a clip's name or its stem, in any case", () => {
    expect(titleNamesAttachment("Talking-Head-01 on the timeline", [clip])).toBe(true);
    expect(titleNamesAttachment("Put my video on the timeline", [clip])).toBe(false);
  });

  it("ignores stems that read as ordinary words, and parts of words", () => {
    expect(titleNamesAttachment("A cut for the ad", ["a.mp4"])).toBe(false);
    expect(titleNamesAttachment("Remove the mistakes", ["take.mp4"])).toBe(false);
    expect(titleNamesAttachment("Music under the intro", ["music.mp3"])).toBe(false);
    expect(titleNamesAttachment("Trim take.mp4", ["take.mp4"])).toBe(true);
  });
});
