// SPDX-FileCopyrightText: 2026 s7video contributors
// SPDX-License-Identifier: MIT
/**
 * A video project's chat is named after what was asked, never after the clips it carried (S7V-103):
 * file and image links, and any attachment's name typed into the text, are left out.
 */
import { replaceComposerContextReferences } from "./composerContextReferences.ts";

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

const stemOf = (name: string) => name.replace(/\.[a-z0-9]{1,8}$/iu, "");

/** A stem counts only when it reads as a file name, not an ordinary word like "take" or "music". */
const looksLikeFileName = (stem: string) => /[\d_-]/u.test(stem);

const namesToHide = (attachmentNames: ReadonlyArray<string>) =>
  [
    ...new Set(
      attachmentNames.flatMap((name) => {
        const trimmed = name.trim();
        const stem = stemOf(trimmed);
        return [trimmed, ...(looksLikeFileName(stem) ? [stem] : [])].filter(
          (candidate) => candidate.length > 0,
        );
      }),
    ),
  ].sort((left, right) => right.length - left.length);

const wholeWord = (name: string, flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(name)}(?![\\p{L}\\p{N}_])`, flags);

/** The prompt's own words, for a video project's chat title. */
export function videoThreadTitleText(text: string, attachmentNames: ReadonlyArray<string>): string {
  const names = namesToHide(attachmentNames);
  let prose = replaceComposerContextReferences(text, (reference) =>
    reference.kind === "file" ||
    reference.kind === "image" ||
    names.some((name) => name.toLowerCase() === reference.label.trim().toLowerCase())
      ? ""
      : reference.label,
  );
  for (const name of names) {
    prose = prose.replace(wholeWord(name, "giu"), "");
  }
  return prose.trim().replace(/\s+/gu, " ");
}

/** Whether a generated title still names one of the attachments. */
export function titleNamesAttachment(title: string, attachmentNames: ReadonlyArray<string>) {
  return namesToHide(attachmentNames).some((name) => wholeWord(name, "iu").test(title));
}
