// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveSampleClipPath } from "./SampleClip.ts";

const sourceTreeSample = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.resolve(
    import.meta.dirname,
    "../../../desktop/resources/sample/sample-interview.mp4",
  );
});

describe("resolveSampleClipPath (S7V-147)", () => {
  it.effect("should use the packaged app's sample folder first", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const resources = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-sample-" });
      const file = path.join(resources, "sample-interview.mp4");
      yield* fileSystem.writeFileString(file, "");
      expect(yield* resolveSampleClipPath({ S7VIDEO_SAMPLE_DIR: resources })).toBe(file);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("should skip a folder inside app.asar, a relative one or one without the clip", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const empty = yield* fileSystem.makeTempDirectoryScoped({ prefix: "s7v-sample-" });
      const expected = yield* sourceTreeSample;
      for (const folder of [
        "/Applications/Editor.app/Contents/Resources/app.asar/sample",
        "sample",
        empty,
      ]) {
        expect(yield* resolveSampleClipPath({ S7VIDEO_SAMPLE_DIR: folder })).toBe(expected);
      }
      expect(yield* resolveSampleClipPath({})).toBe(expected);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
