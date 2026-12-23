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

/** Least room, in shared-estimator tokens, that the latest four turns must
 * leave in a bounded history budget before any summary call is worth making.
 * Below it a summary could not travel with the verbatim tail, so the request
 * keeps the tail and the omission notice and spends no call. */
export const MIN_CONVERSATION_SUMMARY_ROOM_TOKENS = 256;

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
  | {
      readonly kind: 'fallback';
      readonly reason: 'too_short' | 'over_budget' | 'no_summary_room';
    };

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
 * 3. with four or fewer turns there is nothing to summarize;
 * 4. a bounded route first measures the room the latest four turns leave and
 *    makes no call below the minimum; the summary asks for at most that room.
 */
export async function planConversationContext(
  read: Loaded,
  fits: ConversationContextPorts['fits'],
  fitsSummary?: ConversationContextPorts['fitsSummary'],
  summaryRoom?: ConversationContextPorts['summaryRoom'],
): Promise<ConversationContextPlan> {
  if (read.status !== 'current') {
    const turns = read.turns;
    if (await fits({ turns })) return { kind: 'use', mode: 'full', context: { turns } };
    if (turns.length <= MIN_VERBATIM_TAIL_TURNS) return { kind: 'fallback', reason: 'too_short' };
    const length = await summaryLength(turns, summaryRoom);
    if (length === null) return { kind: 'fallback', reason: 'no_summary_room' };
    const count = await summaryBatch(undefined, turns, length, fitsSummary);
    if (!count) return { kind: 'fallback', reason: 'over_budget' };
    return {
      kind: 'summarize',
      input: { turns: turns.slice(0, count), ...length },
      prefix: prefixWitness(turns, count),
      tail: turns.slice(count),
      partial: count < turns.length - MIN_VERBATIM_TAIL_TURNS,
    };
  }
  const reused = { summary: read.payload, turns: read.tail };
  if (read.payloadKind === 'local_summary' && (await fits(reused)))
    return { kind: 'use', mode: 'checkpoint', context: reused };
  if (read.payloadKind !== 'local_summary' || read.tail.length <= MIN_VERBATIM_TAIL_TURNS)
    return { kind: 'fallback', reason: 'too_short' };
  const length = await summaryLength(read.tail, summaryRoom);
  if (length === null) return { kind: 'fallback', reason: 'no_summary_room' };
  const added = await summaryBatch(read.payload, read.tail, length, fitsSummary);
  if (!added) return { kind: 'fallback', reason: 'over_budget' };
  const covered = [...read.prefix.entries, ...prefixWitness(read.tail, added).entries];
  return {
    kind: 'summarize',
    input: { previousSummary: read.payload, turns: read.tail.slice(0, added), ...length },
    prefix: { count: covered.length, entries: covered },
    tail: read.tail.slice(added),
    partial: added < read.tail.length - MIN_VERBATIM_TAIL_TURNS,
  };
}

/** The summary length target for a bounded route: `{}` when the route has no
 * room port, `null` when the latest four turns leave less than the minimum. */
async function summaryLength(
  turns: readonly ConversationContextTurn[],
  summaryRoom?: ConversationContextPorts['summaryRoom'],
): Promise<{ summaryTokens?: number } | null> {
  if (!summaryRoom) return {};
  const { room, summaryTokens } = await summaryRoom(turns.slice(-MIN_VERBATIM_TAIL_TURNS));
  return room >= MIN_CONVERSATION_SUMMARY_ROOM_TOKENS && summaryTokens > 0
    ? { summaryTokens }
    : null;
}

/** The oldest turns before the latest four that one summary request may
 * cover: all of them, or with a request bound the longest fitting run. A turn
 * is never cut to fit; when not even the next one fits, the count is zero. */
async function summaryBatch(
  previousSummary: string | undefined,
  turns: readonly ConversationContextTurn[],
  length: { summaryTokens?: number },
  fitsSummary?: ConversationContextPorts['fitsSummary'],
) {
  const most = turns.length - MIN_VERBATIM_TAIL_TURNS;
  if (!fitsSummary) return most;
  const input = (count: number) => ({
    ...(previousSummary === undefined ? {} : { previousSummary }),
    turns: turns.slice(0, count),
    ...length,
  });
  let count = 0;
  while (count < most && (await fitsSummary(input(count + 1)))) count++;
  return count;
}

/** All eligible turns visible to this read, oldest first. */
export function knownTurnCount(read: Loaded) {
  return read.status === 'current' ? read.prefix.count + read.tail.length : read.turns.length;
}

/**
 * Honest fallback: the longest verbatim suffix that fits, and never fewer than
 * the latest four turns (the existing behavior). Older turns are reported as
 * omitted instead of silently dropped. Only when that minimum holds part of a
 * long transcript may it shrink to fit, so a transcript cannot crowd the
 * current message out of a small window.
 */
export async function verbatimTailFallback(read: Loaded, fits: ConversationContextPorts['fits']) {
  const turns = read.status === 'current' ? read.tail : read.turns;
  let start = Math.max(0, turns.length - MIN_VERBATIM_TAIL_TURNS);
  while (start > 0 && (await fits({ turns: turns.slice(start - 1) }))) start--;
  while (
    turns.slice(start).some((turn) => turn.transcriptPart) &&
    !(await fits({ turns: turns.slice(start) }))
  )
    start++;
  const kept = turns.slice(start);
  return {
    context: { turns: kept },
    omittedOlderTurns: knownTurnCount(read) > kept.length,
  };
}
