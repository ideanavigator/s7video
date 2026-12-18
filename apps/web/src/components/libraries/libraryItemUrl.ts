// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
// URLs for a library's files (S7V-151): logos to show and music to play, minted as `library-item`
// asset URLs on the environment the page names. Tests pass `urlOf` instead of a server.
import type { EnvironmentId, LibraryId, LibraryItem } from "@t3tools/contracts";
import { createContext, useContext } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";

export interface LibraryItemUrls {
  readonly environmentId: EnvironmentId | null;
  readonly urlOf?: ((libraryId: LibraryId, item: LibraryItem) => string | null) | undefined;
}

export const LibraryItemUrlContext = createContext<LibraryItemUrls>({ environmentId: null });

/** The item's file as a URL, or null while there is none (missing file, not yet minted). */
export function useLibraryItemUrl(
  libraryId: LibraryId,
  item: LibraryItem,
  enabled: boolean,
): string | null {
  const { environmentId, urlOf } = useContext(LibraryItemUrlContext);
  const live = enabled && urlOf === undefined;
  const url = useAssetUrlState(
    live ? environmentId : null,
    live ? { _tag: "library-item", libraryId, itemId: item.id } : null,
    // A relinked or replaced file gets a new URL.
    `${item.file}:${item.meta.sha256}`,
  );
  if (!enabled) return null;
  if (urlOf !== undefined) return urlOf(libraryId, item);
  return url._tag === "Success" ? url.url : null;
}
