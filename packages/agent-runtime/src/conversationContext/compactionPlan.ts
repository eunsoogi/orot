import type {
  ConversationCheckpointRead,
  ConversationContextPorts,
  ConversationContextTurn,
  ConversationPrefixWitness,
  ConversationPromptContext,
  ConversationSummaryInput,
} from './contracts';

/** The latest eligible turns always stay verbatim after any summary. */
export const MIN_VERBATIM_TAIL_TURNS = 4;

/** Upper bound for a stored summary, matching the app checkpoint store. */
export const MAX_CONVERSATION_SUMMARY_BYTES = 256 * 1024;

export type ConversationContextPlan =
  | {
      readonly kind: 'use';
      readonly mode: 'full' | 'checkpoint';
      readonly context: ConversationPromptContext;
    }
  | {
      readonly kind: 'summarize';
      readonly input: ConversationSummaryInput;
      /** Prefix the new summary covers; `tail` follows it verbatim. */
      readonly prefix: ConversationPrefixWitness;
      readonly tail: readonly ConversationContextTurn[];
      /** True when a bounded summary request covers only the oldest part of
       * the turns before the latest four. */
      readonly partial: boolean;
    }
  | { readonly kind: 'fallback'; readonly reason: 'too_short' | 'over_budget' };

type Loaded = Extract<ConversationCheckpointRead, { turns: unknown } | { status: 'current' }>;

export function prefixWitness(
  turns: readonly ConversationContextTurn[],
  count: number,
): ConversationPrefixWitness {
  return {
    count,
    entries: turns.slice(0, count).map(({ id, createdAt, digest }) => ({ id, createdAt, digest })),
  };
}

/**
 * Decide from the route's own budget, never from a turn count:
 * 1. the whole session or the reusable checkpoint plus its tail fits: send it;
 * 2. otherwise summarize everything except the latest four turns, extending a
 *    current checkpoint with only the newly covered turns;
 * 3. with four or fewer turns there is nothing to summarize.
 */
export function planConversationContext(
  read: Loaded,
  fits: ConversationContextPorts['fits'],
  fitsSummary?: ConversationContextPorts['fitsSummary'],
): ConversationContextPlan {
  if (read.status !== 'current') {
    const turns = read.turns;
    if (fits({ turns })) return { kind: 'use', mode: 'full', context: { turns } };
    if (turns.length <= MIN_VERBATIM_TAIL_TURNS) return { kind: 'fallback', reason: 'too_short' };
    const count = summaryBatch(undefined, turns, fitsSummary);
    if (!count) return { kind: 'fallback', reason: 'over_budget' };
    return {
      kind: 'summarize',
      input: { turns: turns.slice(0, count) },
      prefix: prefixWitness(turns, count),
      tail: turns.slice(count),
      partial: count < turns.length - MIN_VERBATIM_TAIL_TURNS,
    };
  }
  const reused = { summary: read.payload, turns: read.tail };
  if (read.payloadKind === 'local_summary' && fits(reused))
    return { kind: 'use', mode: 'checkpoint', context: reused };
  if (read.payloadKind !== 'local_summary' || read.tail.length <= MIN_VERBATIM_TAIL_TURNS)
    return { kind: 'fallback', reason: 'too_short' };
  const added = summaryBatch(read.payload, read.tail, fitsSummary);
  if (!added) return { kind: 'fallback', reason: 'over_budget' };
  const covered = [...read.prefix.entries, ...prefixWitness(read.tail, added).entries];
  return {
    kind: 'summarize',
    input: { previousSummary: read.payload, turns: read.tail.slice(0, added) },
    prefix: { count: covered.length, entries: covered },
    tail: read.tail.slice(added),
    partial: added < read.tail.length - MIN_VERBATIM_TAIL_TURNS,
  };
}

/** The oldest turns before the latest four that one summary request may
 * cover: all of them, or with a request bound the longest fitting run. */
function summaryBatch(
  previousSummary: string | undefined,
  turns: readonly ConversationContextTurn[],
  fitsSummary?: ConversationContextPorts['fitsSummary'],
) {
  const most = turns.length - MIN_VERBATIM_TAIL_TURNS;
  if (!fitsSummary) return most;
  const input = (count: number) => ({
    ...(previousSummary === undefined ? {} : { previousSummary }),
    turns: turns.slice(0, count),
  });
  let count = 0;
  while (count < most && fitsSummary(input(count + 1))) count++;
  return count;
}

/** All eligible turns visible to this read, oldest first. */
export function knownTurnCount(read: Loaded) {
  return read.status === 'current' ? read.prefix.count + read.tail.length : read.turns.length;
}

/**
 * Honest fallback: the longest verbatim suffix that fits, and never fewer than
 * the latest four turns (the existing behavior). Older turns are reported as
 * omitted instead of silently dropped.
 */
export function verbatimTailFallback(read: Loaded, fits: ConversationContextPorts['fits']) {
  const turns = read.status === 'current' ? read.tail : read.turns;
  let start = Math.max(0, turns.length - MIN_VERBATIM_TAIL_TURNS);
  while (start > 0 && fits({ turns: turns.slice(start - 1) })) start--;
  const kept = turns.slice(start);
  return {
    context: { turns: kept },
    omittedOlderTurns: knownTurnCount(read) > kept.length,
  };
}
