// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A project's posters (S7V-149): `<project>/.s7cache/posters/<32 hex>.png`, drawn by
 * `EditFrameService.poster`. These are the only files a project-poster URL serves.
 */
import type { ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { openMediaFile } from "../assets/MediaFile.ts";
import { CACHE_DIR } from "../edit/EditProjectLayout.ts";
import * as ProjectService from "../project/ProjectService.ts";

const POSTER_NAME = /^[0-9a-f]{32}\.png$/;

/** A poster file name the frame service could have written: nothing else is signed or served. */
export const isProjectPosterName = (name: string): boolean => POSTER_NAME.test(name);

/**
 * The poster, opened from its expected real path with `openMediaFile` (no-follow, identity
 * re-checked), or null for another name, a removed project, or a link on the way.
 */
export const openProjectPoster = Effect.fn("projectPosterFile.openProjectPoster")(function* (
  projectId: ProjectId,
  name: string,
) {
  if (!isProjectPosterName(name)) return null;
  const projects = yield* ProjectService.ProjectService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = yield* projects.getById(projectId).pipe(Effect.orElseSucceed(Option.none));
  if (Option.isNone(project)) return null;
  const realRoot = yield* fileSystem
    .realPath(path.resolve(project.value.workspaceRoot))
    .pipe(Effect.orElseSucceed(() => null));
  if (realRoot === null) return null;
  const poster = path.join(realRoot, CACHE_DIR, "posters", name);
  const file = yield* openMediaFile(poster).pipe(Effect.orElseSucceed(() => null));
  return file === null ? null : { path: poster, file };
});
