import type {
  PromptCheckpointInput,
  PromptCheckpointPlan,
  PromptCheckpointRead,
} from '../../storage/conversationPromptTurns';
import { promptPrefixMatches } from '../../storage/conversationPromptTurns';
import { validPromptCheckpointInput } from '../../storage/conversationPromptSession';
import { stableJson } from './evidenceUtils';
import type { createConversationContextPorts } from './conversationContextPorts';

type Store = Parameters<typeof createConversationContextPorts>[0]['storage'];
type Read = Extract<PromptCheckpointRead, { status: 'current' }>;

/** A second measured compaction can need several summaries. Its already
 * admitted durable prefix remains authoritative until a complete replacement
 * fits. The existing private context graph sees only prospective progress;
 * no interim summary becomes a cold checkpoint or retires the original. */
export function prospectiveDialogueCheckpoint(
  storage: Store,
  expected: { covered: number; summary: string },
) {
  let original: Read | undefined;
  let pending:
    { input: PromptCheckpointInput; plan: PromptCheckpointPlan } | undefined;
  async function read(...args: Parameters<Store['readPromptCheckpoint']>) {
    const actual = await storage.readPromptCheckpoint(...args);
    if (actual.status !== 'current')
      return actual.status === 'cancelled'
        ? actual
        : { status: 'owner_changed' as const };
    if (
      actual.prefix.count !== expected.covered ||
      actual.payloadKind !== 'local_summary' ||
      actual.payload !== expected.summary
    )
      return { status: 'owner_changed' as const };
    original ??= actual;
    if (stableJson(actual.storedRow) !== stableJson(original.storedRow))
      return { status: 'owner_changed' as const };
    if (!pending) return actual;
    const { prefix, payload, payloadKind } = pending.input;
    const entries = [...actual.prefix.entries, ...actual.tail];
    if (
      prefix.count < actual.prefix.count ||
      !promptPrefixMatches(entries, prefix.entries) ||
      !promptPrefixMatches(entries.slice(prefix.count), pending.plan.tail)
    )
      return { status: 'owner_changed' as const };
    // The original stored row remains the CAS precondition. Only the in-memory
    // graph's prefix/payload/tail projection advances.
    return {
      ...actual,
      prefix,
      payload,
      payloadKind,
      tail: actual.tail.slice(prefix.count - actual.prefix.count),
    };
  }
  const staged: Store = {
    ...storage,
    readPromptCheckpoint: read,
    async publishPromptCheckpoint(input, signal, plan) {
      if (signal.aborted) return 'cancelled';
      if (!validPromptCheckpointInput(input)) return 'invalid';
      if (
        !original ||
        !plan ||
        stableJson(plan.previous) !== stableJson(original.storedRow) ||
        input.prefix.count <=
          (pending?.input.prefix.count ?? original.prefix.count)
      )
        return 'prefix_changed';
      if (!(await storage.promptRouteIsCurrent(input, plan.generation)))
        return 'owner_changed';
      const prior = pending;
      pending = { input, plan };
      const checked = await read(
        input.sessionId,
        input.version,
        input.routeKey,
        signal,
      );
      if (checked.status !== 'current' || checked.payload !== input.payload) {
        pending = prior;
        return signal.aborted ? 'cancelled' : 'prefix_changed';
      }
      return 'published'; // private graph progress, not a durable publication
    },
  };
  return {
    storage: staged,
    async commit(signal: AbortSignal) {
      if (!pending) return 'published';
      return storage.publishPromptCheckpoint(
        pending.input,
        signal,
        pending.plan,
      );
    },
  };
}
