import type {
  ConversationCheckpointRead,
  ConversationContextPorts,
  ConversationContextTurn,
  ConversationPrefixWitness,
  ConversationSummaryOutcome,
} from '../src';

/** Synthetic eligible turns; no real user data. */
export function syntheticTurns(count: number, from = 1): ConversationContextTurn[] {
  return Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return {
      id: `turn-${n}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
      question: `Synthetic question ${n} ${'q'.repeat(40)}`,
      answer: `Synthetic answer ${n} ${'a'.repeat(40)}`,
      digest: `digest-${n}`,
    };
  });
}

/**
 * In-memory stand-in for the app checkpoint store, keyed by route identity
 * like the real store: another route never sees this route's checkpoint.
 */
export function syntheticStore(initial: readonly ConversationContextTurn[]) {
  let turns = [...initial];
  const checkpoints = new Map<string, { prefix: ConversationPrefixWitness; summary: string }>();
  return {
    append(more: readonly ConversationContextTurn[]) {
      turns = [...turns, ...more];
    },
    /** Deletes one turn, as a user deletion or withdrawal would. Like the real
     * store, only a deleted covered turn invalidates the checkpoint. */
    remove(id: string) {
      turns = turns.filter((turn) => turn.id !== id);
    },
    ids() {
      return turns.map((turn) => turn.id);
    },
    checkpoints,
    /** The whole session without any checkpoint. */
    session() {
      return { status: 'absent' as const, turns };
    },
    read(route: string): ConversationCheckpointRead {
      const saved = checkpoints.get(route);
      if (!saved) return { status: 'absent', turns };
      const matches = saved.prefix.entries.every((e, i) => turns[i]?.id === e.id);
      if (!matches) {
        checkpoints.delete(route);
        return { status: 'stale', turns };
      }
      return {
        status: 'current',
        payloadKind: 'local_summary',
        payload: saved.summary,
        prefix: saved.prefix,
        tail: turns.slice(saved.prefix.count),
      };
    },
    publish(route: string, prefix: ConversationPrefixWitness, summary: string) {
      if (!prefix.entries.every((e, i) => turns[i]?.id === e.id)) return 'prefix_changed' as const;
      checkpoints.set(route, { prefix, summary });
      return 'published' as const;
    },
  };
}

/** Budget by serialized size, standing in for the route's request budget. */
export function syntheticPorts(
  store: ReturnType<typeof syntheticStore>,
  options: {
    route?: string;
    budgetBytes: number;
    summarize?: (
      input: Parameters<ConversationContextPorts['summarize']>[0],
    ) => ConversationSummaryOutcome;
  },
) {
  const route = options.route ?? 'route-a';
  const summarize = jest.fn(
    async (input: Parameters<ConversationContextPorts['summarize']>[0]) =>
      options.summarize?.(input) ?? {
        status: 'summary' as const,
        text: `Summary of ${input.turns.length}`,
      },
  );
  const publish = jest.fn(async (prefix: ConversationPrefixWitness, summary: string) =>
    store.publish(route, prefix, summary),
  );
  const ports: ConversationContextPorts = {
    read: async () => store.read(route),
    readSession: async () => store.session(),
    fits: (context) => JSON.stringify(context).length <= options.budgetBytes,
    summarize,
    publish,
  };
  return { ports, summarize, publish };
}
