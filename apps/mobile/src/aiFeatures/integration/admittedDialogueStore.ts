import type {
  EligiblePromptTurn,
  PromptCheckpointInput,
  PromptCheckpointPlan,
  PromptCheckpointRead,
  PromptPrefixEntry,
} from '../../storage/conversationPromptTurns';
import { MIN_VERBATIM_TAIL_TURNS } from '@orot/agent-runtime';
import { validPromptCheckpointInput } from '../../storage/conversationPromptSession';
import type { createConversationContextPorts } from './conversationContextPorts';

type Store = Parameters<typeof createConversationContextPorts>[0]['storage'];
type Covered = Readonly<{
  prefix: readonly PromptPrefixEntry[];
  summary: string;
}>;

/** The dialogue one request read when it started. Host-only: it holds the
 * verbatim text and never enters a graph, a log or a capture. */
export type AdmittedDialogue = Readonly<{
  generation: string;
  /** Turns read verbatim, oldest first. */
  turns: readonly EligiblePromptTurn[];
  /** The summary that stands for the turns before `turns`. */
  covered?: Covered;
  /** A stored summary that already covers the first of `turns`. */
  reusable?: Covered;
  /** Older turns that no summary covers were left out. */
  cut?: true;
}>;

/** A request compacts the dialogue that it read when it started. Later
 * changes to the session never reach it, so every step reads this copy. Only
 * the finished summary goes to the store, which decides itself whether the
 * turns it covers are still there. */
export function admittedDialogueStore(
  storage: Store,
  admitted: AdmittedDialogue,
) {
  const { covered, reusable } = admitted;
  const known = covered?.prefix.length ?? 0;
  const entries = [
    ...(covered?.prefix ?? []),
    ...admitted.turns.map(({ id, createdAt, digest }) => ({
      id,
      createdAt,
      digest,
    })),
  ];
  let summary = covered ?? reusable;
  let pending:
    { input: PromptCheckpointInput; plan: PromptCheckpointPlan } | undefined;
  const staged: Store = {
    ...storage,
    promptRouteIsCurrent: async () => true,
    async readEligiblePromptSession(_id, _version, signal) {
      if (signal.aborted || known) return null;
      // The reusable summary left too few turns verbatim; start again.
      summary = undefined;
      return [...admitted.turns];
    },
    async readPromptCheckpoint(
      _id,
      _version,
      _route,
      signal,
    ): Promise<PromptCheckpointRead> {
      if (signal.aborted) return { status: 'cancelled' };
      if (!summary) return { status: 'absent', turns: admitted.turns };
      const count = summary.prefix.length;
      return {
        status: 'current',
        storedRow: {},
        payloadKind: 'local_summary',
        payload: summary.summary,
        prefix: { count, entries: summary.prefix },
        tail: admitted.turns.slice(count - known),
      };
    },
    async publishPromptCheckpoint(input, signal, plan) {
      if (signal.aborted) return 'cancelled';
      const { count } = input.prefix;
      if (
        !plan ||
        !validPromptCheckpointInput(input) ||
        count <= (summary?.prefix.length ?? 0) ||
        count > entries.length
      )
        return 'invalid';
      pending = { input, plan };
      summary = { prefix: input.prefix.entries, summary: input.payload };
      return 'published'; // progress of this request, not a stored summary
    },
  };
  return {
    storage: staged,
    /** Offer the finished summary to later requests. The answer never
     * depends on whether the store still accepts it. */
    async commit(signal: AbortSignal) {
      if (!pending) return;
      const { input, plan } = pending;
      const stored = await storage.readPromptCheckpoint(
        input.sessionId,
        input.version,
        input.routeKey,
        signal,
      );
      const previous = stored.status === 'current' ? stored : undefined;
      if (
        previous &&
        previous.prefix.count >= input.prefix.count &&
        previous.tail.length >= MIN_VERBATIM_TAIL_TURNS
      )
        return;
      await storage.publishPromptCheckpoint(input, signal, {
        ...plan,
        previous: previous?.storedRow ?? null,
      });
    },
  };
}
