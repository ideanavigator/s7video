import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput } from "./git.ts";
import {
  AuthAccessWriteScope,
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  // Cancelling stops an engine job (a transcription or export) that an agent or the user started.
  [WS_METHODS.engineJobsCancel]: AuthOrchestrationOperateScope,
  // Export writes a video into the project and runs FFmpeg.
  [WS_METHODS.exportStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.exportInterchange]: AuthOrchestrationOperateScope,
  // Edits rewrite the project's edit.json and move its undo history. The handler refuses
  // putMedia: media enters only through the media.* imports below (S7V-066).
  [WS_METHODS.editApply]: AuthOrchestrationOperateScope,
  [WS_METHODS.editUndo]: AuthOrchestrationOperateScope,
  [WS_METHODS.editRedo]: AuthOrchestrationOperateScope,
  // Tagging, restoring and deleting change the project's version list (S7V-069); listing and
  // reading a version need only read scope, like edit.get.
  [WS_METHODS.editVersionTag]: AuthOrchestrationOperateScope,
  [WS_METHODS.editVersionRestore]: AuthOrchestrationOperateScope,
  [WS_METHODS.editVersionDelete]: AuthOrchestrationOperateScope,
  // S7V-050: cleaning removes saved versions (undo history); "Not now" writes the history log.
  [WS_METHODS.editHistoryClean]: AuthOrchestrationOperateScope,
  [WS_METHODS.editHistoryDismiss]: AuthOrchestrationOperateScope,
  // S7V-081: these rewrite the project's comments file; listing needs only read scope.
  [WS_METHODS.commentsCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.commentsUpdate]: AuthOrchestrationOperateScope,
  [WS_METHODS.commentsRemove]: AuthOrchestrationOperateScope,
  [WS_METHODS.commentsResolve]: AuthOrchestrationOperateScope,
  [WS_METHODS.commentsReopen]: AuthOrchestrationOperateScope,
  [WS_METHODS.commentsDismiss]: AuthOrchestrationOperateScope,
  // Transcription loads a 4-6 GB model; the download fetches 2.3-3.7 GB from Hugging Face.
  [WS_METHODS.transcribeRun]: AuthOrchestrationOperateScope,
  [WS_METHODS.transcribeModelsDownload]: AuthOrchestrationOperateScope,
  [WS_METHODS.transcribeModelsDismiss]: AuthOrchestrationOperateScope,
  // Imports read any file on this machine and write into the project's edit.json and assets/,
  // so they also need filesystem read (added in clientRpcRequiredScopes).
  [WS_METHODS.mediaImportPlan]: AuthOrchestrationOperateScope,
  [WS_METHODS.mediaImport]: AuthOrchestrationOperateScope,
  [WS_METHODS.mediaRelink]: AuthOrchestrationOperateScope,
  [WS_METHODS.mediaRetryAttachment]: AuthOrchestrationOperateScope,
  // S7V-150: these write a library's folder or a project's project.json (its library link).
  // addFiles and relink also read any file on this machine (clientRpcRequiredScopes).
  [WS_METHODS.libraryCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryRename]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryAddFiles]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryRemoveItem]: AuthOrchestrationOperateScope,
  [WS_METHODS.librarySetBrandColours]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryRelink]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryLinkProject]: AuthOrchestrationOperateScope,
  // S7V-151: write library.json; locate gives a path on this machine, for Show in Finder.
  [WS_METHODS.librarySetColour]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryRenameItem]: AuthOrchestrationOperateScope,
  [WS_METHODS.libraryLocate]: AuthOrchestrationOperateScope,
  // S7V-149: making a project writes a folder and links a library; a description writes
  // project.json. Summaries and posters need only read scope.
  [WS_METHODS.videoProjectCreate]: AuthOrchestrationOperateScope,
  [WS_METHODS.videoProjectSetDescription]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);

/** These take a path on the host and read the file there, like the filesystem browser. */
const MEDIA_HOST_PATH_METHODS: ReadonlySet<string> = new Set([
  WS_METHODS.mediaImportPlan,
  WS_METHODS.mediaImport,
  WS_METHODS.mediaRelink,
  WS_METHODS.libraryAddFiles,
  WS_METHODS.libraryRelink,
]);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (MEDIA_HOST_PATH_METHODS.has(method)) {
    return [AuthOrchestrationOperateScope, AuthFilesystemReadScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
