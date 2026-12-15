import type {
  ConversationContextPorts,
  ConversationSummaryOutcome,
  ConversationSummaryInput,
} from '@orot/agent-runtime';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';

type PromptCheckpointStore = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  | 'readEligiblePromptSession'
  | 'readPromptCheckpoint'
  | 'publishPromptCheckpoint'
  | 'selectPromptRoute'
  | 'promptRouteIsCurrent'
>;

/**
 * Binds the agent-runtime context workflow to one session, version and route.
 *
 * Create fresh ports for each new selection, even on a switch back. Only
 * the first read may select a route. A delayed settlement read or publication
 * is tied to that generation and cannot reclaim it from a newer selection.
 * The generation stays local to this binding, outside the model and graph.
 */
export function createConversationContextPorts(input: {
  readonly storage: PromptCheckpointStore;
  readonly session: { readonly id: string; readonly version: number };
  readonly routeKey: string;
  /** The route's request budget check for the prior dialogue. */
  readonly fits: ConversationContextPorts['fits'];
  /** Same provider, model and account, with per-call authorization. */
  readonly summarize: (
    input: ConversationSummaryInput,
    signal: AbortSignal,
  ) => Promise<ConversationSummaryOutcome>;
  readonly now?: () => Date;
}): ConversationContextPorts {
  const { storage, session, routeKey } = input;
  const route = { sessionId: session.id, version: session.version, routeKey };
  let selection: Promise<string | null> | undefined;
  const stillSelected = async (signal: AbortSignal) => {
    const generation = await selection;
    return (
      !!generation &&
      !signal.aborted &&
      (await storage.promptRouteIsCurrent(route, generation)) &&
      !signal.aborted
    );
  };
  const unavailable = (signal: AbortSignal) =>
    signal.aborted
      ? { status: 'cancelled' as const }
      : { status: 'owner_changed' as const };
  return {
    async read(signal) {
      if (signal.aborted) return unavailable(signal);
      selection ??= storage.selectPromptRoute(route, signal);
      if (!(await selection) || signal.aborted) return unavailable(signal);
      const read = await storage.readPromptCheckpoint(
        route.sessionId,
        route.version,
        route.routeKey,
        signal,
      );
      return (await stillSelected(signal)) ? read : unavailable(signal);
    },
    // The whole session without a checkpoint, used when a tail deletion left
    // the checkpoint without the latest four turns. A null read means the
    // request was cancelled or the archive owner retired.
    async readSession(signal) {
      const turns = await storage.readEligiblePromptSession(
        route.sessionId,
        route.version,
        signal,
      );
      if (turns && (await stillSelected(signal)))
        return { status: 'absent', turns };
      return unavailable(signal);
    },
    fits: input.fits,
    async summarize(context, signal) {
      if (!(await stillSelected(signal))) return { status: 'cancelled' };
      return input.summarize(context, signal);
    },
    async publish(prefix, summary, signal) {
      const generation = await selection;
      if (!generation) return unavailable(signal).status;
      return storage.publishPromptCheckpoint(
        {
          ...route,
          prefix,
          payloadKind: 'local_summary',
          payload: summary,
          createdAt: (input.now?.() ?? new Date()).toISOString(),
        },
        signal,
        generation,
      );
    },
  };
}
