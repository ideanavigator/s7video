// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// The sample clip the app ships for "Try a sample clip" (S7V-147): a CC-BY-4.0 talk, credited in
// NOTICE. The desktop app ships it as an extra resource, outside app.asar, because the engine
// reads it with FFmpeg; development finds it in the source tree.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** Set by the desktop app to its packaged `Resources/sample`. */
const SAMPLE_DIR_ENV_VAR = "S7VIDEO_SAMPLE_DIR";

const SAMPLE_CLIP_FILE = "sample-interview.mp4";

/** The sample clip's absolute path, or undefined when this copy of the app has none. */
export const resolveSampleClipPath = Effect.fn("SampleClip.resolvePath")(function* (
  env: Readonly<Record<string, string | undefined>>,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const candidates = [
    env[SAMPLE_DIR_ENV_VAR],
    // src/media/ in the source tree, dist/ in a bundled server.
    path.resolve(import.meta.dirname, "../../../desktop/resources/sample"),
    path.resolve(import.meta.dirname, "../../desktop/resources/sample"),
  ];
  for (const candidate of candidates) {
    if (!candidate || !path.isAbsolute(candidate) || /\.asar(?:[\\/]|$)/u.test(candidate)) {
      continue;
    }
    const file = path.join(candidate, SAMPLE_CLIP_FILE);
    const found = yield* fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false));
    if (found) return file;
  }
  return undefined;
});
