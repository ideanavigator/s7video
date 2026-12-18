import { normalizeProjectPathForComparison } from "@t3tools/shared/path";

export type FirstRunDecision = "pending" | "app" | "wizard";

export interface FirstRunGateState {
  readonly decision: FirstRunDecision;
  readonly stalled: boolean;
}

type FirstRunGateEvent =
  | { readonly type: "evidence"; readonly decision: FirstRunDecision }
  | { readonly type: "timeout" };

interface FirstRunWorkspaceInput {
  readonly primaryEnvironmentId: string | null;
  readonly serverCwd: string | null;
  readonly bootstrapProjectId?: string | undefined;
  readonly bootstrapThreadId?: string | undefined;
  readonly bootstrapProjectCreated?: boolean | undefined;
  readonly bootstrapThreadCreated?: boolean | undefined;
  readonly projects: ReadonlyArray<{
    readonly id: string;
    readonly environmentId: string;
    readonly workspaceRoot: string;
  }>;
  readonly threads: ReadonlyArray<{
    readonly id: string;
    readonly projectId: string;
    readonly environmentId: string;
    readonly latestRun: unknown;
    readonly latestUserMessageAt: string | null;
    readonly runtime: unknown;
  }>;
}

interface FirstRunDecisionInput {
  readonly enabled: boolean;
  readonly hydrated: boolean;
  readonly completed: boolean;
  readonly bootstrapped: boolean;
  readonly authoritative: boolean;
  readonly workspaceAuthoritative: boolean;
  readonly workspaceProvenanceAuthoritative: boolean;
  readonly catalogReady: boolean;
  readonly serverConfigAvailable: boolean;
  readonly workspaceFresh: boolean;
  readonly projectCount: number;
  readonly threadCount: number;
}

export function isFirstRunWorkspaceProvenanceAuthoritative(input: {
  readonly welcomeReceived: boolean;
  readonly bootstrapStatus: "pending" | "complete" | null;
}): boolean {
  return input.welcomeReceived && input.bootstrapStatus !== "pending";
}

export function transitionFirstRunGateState(
  state: FirstRunGateState,
  event: FirstRunGateEvent,
): FirstRunGateState {
  if (event.type === "timeout") {
    return state.decision === "pending" && !state.stalled ? { ...state, stalled: true } : state;
  }

  if (event.decision === "pending" || state.decision === event.decision) {
    return state;
  }

  return { decision: event.decision, stalled: false };
}

export function isFreshFirstRunWorkspace(input: FirstRunWorkspaceInput): boolean {
  if (input.projects.length > 1 || input.threads.length > 1) {
    return false;
  }

  const bootstrapProject = input.projects[0];
  if (bootstrapProject !== undefined) {
    if (
      input.bootstrapProjectCreated !== true ||
      input.bootstrapProjectId !== bootstrapProject.id ||
      input.serverCwd === null ||
      bootstrapProject.environmentId !== input.primaryEnvironmentId ||
      normalizeProjectPathForComparison(bootstrapProject.workspaceRoot) !==
        normalizeProjectPathForComparison(input.serverCwd)
    ) {
      return false;
    }
  }

  const bootstrapThread = input.threads[0];
  if (bootstrapThread === undefined) {
    return true;
  }

  return (
    bootstrapProject !== undefined &&
    input.bootstrapThreadCreated === true &&
    input.bootstrapThreadId === bootstrapThread.id &&
    bootstrapThread.environmentId === input.primaryEnvironmentId &&
    bootstrapThread.projectId === bootstrapProject.id &&
    bootstrapThread.latestRun === null &&
    bootstrapThread.latestUserMessageAt === null &&
    bootstrapThread.runtime === null
  );
}

export function resolveFirstRunDecision(input: FirstRunDecisionInput): {
  readonly decision: FirstRunDecision;
  readonly persistCompletion: boolean;
} {
  if (!input.enabled || (input.hydrated && input.completed)) {
    return { decision: "app", persistCompletion: false };
  }

  if (!input.hydrated) {
    return { decision: "pending", persistCompletion: false };
  }

  if (input.projectCount > 1 || input.threadCount > 1) {
    return {
      decision: "app",
      persistCompletion:
        input.bootstrapped &&
        input.authoritative &&
        input.workspaceAuthoritative &&
        input.catalogReady &&
        input.serverConfigAvailable,
    };
  }

  if (
    !input.bootstrapped ||
    !input.authoritative ||
    !input.workspaceProvenanceAuthoritative ||
    !input.catalogReady ||
    !input.serverConfigAvailable
  ) {
    return { decision: "pending", persistCompletion: false };
  }

  return input.workspaceFresh
    ? { decision: "wizard", persistCompletion: false }
    : { decision: "app", persistCompletion: input.workspaceAuthoritative };
}

export function resolveHostedFirstRunDecision(hydrated: boolean): {
  readonly decision: FirstRunDecision;
  readonly persistCompletion: boolean;
} {
  return { decision: hydrated ? "app" : "pending", persistCompletion: false };
}

export type SetupFlavour = "editor" | "t3";

/**
 * Which set-up `/welcome` shows (S7V-147): s7video's four steps in the editor shell on this Mac,
 * otherwise T3 Code's wizard, which still connects other computers and sets up coding agents.
 * "Run set-up again" asks for the editor's set-up by name, so the Developer setting it sits
 * behind doesn't send it to T3 Code's.
 */
export function resolveSetupFlavour(input: {
  /** The build's editor shell (brand config). */
  readonly editorBuild: boolean;
  readonly developerSettingOn: boolean;
  /** This browser is signed in to its own server, not a hosted page waiting for a computer. */
  readonly localAvailable: boolean;
  /** Set-up came back from a sign-in for this computer (`#agents:<id>`). */
  readonly resumeEnvironmentId: string | undefined;
  readonly primaryEnvironmentId: string | null;
  readonly requested: "editor" | undefined;
}): SetupFlavour {
  if (!input.editorBuild || !input.localAvailable) return "t3";
  if (
    input.resumeEnvironmentId !== undefined &&
    input.resumeEnvironmentId !== input.primaryEnvironmentId
  ) {
    return "t3";
  }
  if (input.requested === "editor") return "editor";
  return input.developerSettingOn ? "t3" : "editor";
}
