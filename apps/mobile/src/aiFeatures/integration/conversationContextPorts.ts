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
  | 'discardPromptCheckpoints'
>;

/**
 * Binds the agent-runtime context workflow to one session, version and route.
 *
 * A session keeps checkpoints for at most one route. When the current route
 * has no reusable checkpoint (absent or stale), every other route's checkpoint
 * for the session is discarded before anything else happens. A provider,
 * model or key change therefore drops the old summary explicitly, and
 * switching back later starts again from the transcript instead of reusing it.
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
  return {
    async read(signal) {
      const read = await storage.readPromptCheckpoint(
        session.id,
        session.version,
        routeKey,
        signal,
      );
      if (read.status === 'absent' || read.status === 'stale')
        await storage.discardPromptCheckpoints(session.id);
      return read;
    },
    // The whole session without a checkpoint, used when a tail deletion left
    // the checkpoint without the latest four turns. A null read means the
    // request was cancelled or the archive owner retired.
    async readSession(signal) {
      const turns = await storage.readEligiblePromptSession(
        session.id,
        session.version,
        signal,
      );
      if (turns) return { status: 'absent', turns };
      return { status: signal.aborted ? 'cancelled' : 'owner_changed' };
    },
    fits: input.fits,
    summarize: input.summarize,
    publish: (prefix, summary, signal) =>
      storage.publishPromptCheckpoint(
        {
          sessionId: session.id,
          version: session.version,
          routeKey,
          prefix,
          payloadKind: 'local_summary',
          payload: summary,
          createdAt: (input.now?.() ?? new Date()).toISOString(),
        },
        signal,
      ),
  };
}
