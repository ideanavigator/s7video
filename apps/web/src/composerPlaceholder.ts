export const DEFAULT_COMPOSER_PLACEHOLDER = "Ask anything. @ files, $ skills, / commands";

/** s7video (S7V-102): a video project's composer suggests something to say about the video. */
const VIDEO_PROJECT_COMPOSER_PLACEHOLDER =
  "Tell me what to change, e.g. 'cut the pauses' or 'add captions'";

export function composerPlaceholder(videoProject: boolean): string {
  return videoProject ? VIDEO_PROJECT_COMPOSER_PLACEHOLDER : DEFAULT_COMPOSER_PLACEHOLDER;
}
