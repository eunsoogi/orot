import { originalMeasuredDialogueTail } from './originalMeasuredDialogueTail';
import {
  MIN_VERBATIM_TAIL_TURNS,
  type ConversationContextPorts,
  type ConversationSummaryOutcome,
  type ConversationSummaryInput,
} from '@orot/agent-runtime';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type {
  EligiblePromptTurn,
  PromptCheckpointPlan,
} from '../../storage/conversationPromptTurns';

type PromptCheckpointStore = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  | 'readEligiblePromptSession'
  | 'readPromptCheckpoint'
  | 'publishPromptCheckpoint'
  | 'selectPromptRoute'
  | 'promptRouteIsCurrent'
>;

/** Keep only the identities of the turns read after the stored prefix (from
 * `offset`), never another transcript. */
function plannedTurns(turns: readonly EligiblePromptTurn[], offset = 0) {
  // An empty or short session is valid here; it simply has no planned tail.
  const entries = turns.map(({ id, createdAt, digest }) => ({
    id,
    createdAt,
    digest,
  }));
  return { offset, entries };
}

/** The verbatim run planned to follow a new prefix: every turn read after
 * it. For a full summary this is the latest four; for a bounded on-device
 * step it also holds the turns that the next step covers. */
function plannedTail(
  planned: ReturnType<typeof plannedTurns>,
  prefixCount: number,
) {
  const tail = planned.entries.slice(prefixCount - planned.offset);
  return prefixCount < planned.offset || tail.length < MIN_VERBATIM_TAIL_TURNS
    ? []
    : tail;
}

/**
 * Binds the agent-runtime context workflow to one session, version and route.
 *
 * Create fresh ports for each new selection, even on a switch back. Only
 * the first read may select a route. A delayed settlement read or publication
 * is tied to that generation and cannot reclaim it from a newer selection.
 * The generation and the expected row stay outside the model and graph.
 */
export function createConversationContextPorts(input: {
  readonly storage: PromptCheckpointStore;
  readonly session: { readonly id: string; readonly version: number };
  readonly routeKey: string;
  /** Measured compaction belongs to the already selected original session.
   * A later append is not another source for this in-flight turn. */
  /** A known model first measures the original whole session, not a previously compacted copy. */
  readonly fullSession?: true;
  readonly pinned?: {
    readonly generation: string;
    readonly parents: readonly Pick<
      EligiblePromptTurn,
      'id' | 'createdAt' | 'digest'
    >[];
  };

  /** The route's request budget check for the prior dialogue. */
  readonly fits: ConversationContextPorts['fits'];
  /** Bound on one summary request for a small model window (on-device). */
  readonly fitsSummary?: ConversationContextPorts['fitsSummary'];
  /** Room a summary may use beside the latest four turns (on-device). */
  readonly summaryRoom?: ConversationContextPorts['summaryRoom'];
  /** Same provider, model and account, with per-call authorization. */
  readonly summarize: (
    input: ConversationSummaryInput,
    signal: AbortSignal,
  ) => Promise<ConversationSummaryOutcome>;
  /** Host-only read witness. Never place route generations in graph state. */
  readonly observeRead?: (
    generation: string,
    turns: readonly EligiblePromptTurn[],
    prefix?: PromptCheckpointPlan['tail'],
    summary?: string,
  ) => void;
  readonly redactText?: (value: string) => string;
  readonly now?: () => Date;
}): ConversationContextPorts {
  const { storage, session, routeKey } = input;
  const route = { sessionId: session.id, version: session.version, routeKey };
  const project = (turns: readonly EligiblePromptTurn[]) => {
    const redact = input.redactText;
    return redact
      ? turns.map(turn => ({
          ...turn,
          question: redact(turn.question),
          answer: redact(turn.answer),
        }))
      : turns;
  };
  let selection: Promise<string | null> | undefined = input.pinned
    ? Promise.resolve(input.pinned.generation)
    : undefined;
  const originalTail = originalMeasuredDialogueTail(input.pinned?.parents);
  // A selection can span requests. Pin the row observed by each request,
  // including its absence, before calling the asynchronous summarizer.
  const plans = new WeakMap<
    AbortSignal,
    Omit<PromptCheckpointPlan, 'tail'> & {
      planned: ReturnType<typeof plannedTurns>;
      summary?: string;
    }
  >();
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
      const generation = await selection;
      if (!generation || signal.aborted) return unavailable(signal);
      const read = await storage.readPromptCheckpoint(
        route.sessionId,
        route.version,
        route.routeKey,
        signal,
        undefined,
        input.fullSession ? { generation } : undefined,
      );
      if (!(await stillSelected(signal))) return unavailable(signal);
      if (input.fullSession) {
        const turns =
          read.status === 'current'
            ? read.fullSession
            : 'turns' in read
              ? read.turns
              : undefined;
        if (!turns) return unavailable(signal);
        input.observeRead?.(generation, turns);
        return { status: 'absent', turns: project(turns) };
      }
      if (read.status === 'current') {
        const { storedRow, ...context } = read;
        const tail = originalTail(context.tail, context.prefix.entries);
        if (!tail) return unavailable(signal);
        plans.set(signal, {
          generation,
          previous: storedRow,
          planned: plannedTurns(tail, context.prefix.count),
        });
        input.observeRead?.(
          generation,
          tail,
          context.prefix.entries,
          context.payload,
        );
        return { ...context, tail: project(tail) };
      }
      if ('turns' in read) {
        const turns = originalTail(read.turns);
        if (!turns) return unavailable(signal);
        input.observeRead?.(generation, turns);
        plans.set(signal, {
          generation,
          previous: null,
          planned: plannedTurns(turns),
        });
        return { ...read, turns: project(turns) };
      }
      return read;
    },
    // The whole session without a checkpoint, used when a tail deletion left
    // the checkpoint without the latest four turns. A null read means the
    // request was cancelled or the archive owner retired.
    async readSession(signal) {
      const plan = plans.get(signal);
      const read = await storage.readEligiblePromptSession(
        route.sessionId,
        route.version,
        signal,
      );
      const turns = read && originalTail(read);
      if (
        turns &&
        (await stillSelected(signal)) &&
        plans.get(signal) === plan
      ) {
        // A short checkpoint still occupies the slot. Only the eligible
        // tail is recalculated when planning its shorter replacement.
        if (plan) plans.set(signal, { ...plan, planned: plannedTurns(turns) });
        if (plan) input.observeRead?.(plan.generation, turns);
        return { status: 'absent', turns: project(turns) };
      }
      return unavailable(signal);
    },
    fits: input.fits,
    ...(input.fitsSummary ? { fitsSummary: input.fitsSummary } : {}),
    ...(input.summaryRoom ? { summaryRoom: input.summaryRoom } : {}),
    async summarize(context, signal) {
      const plan = plans.get(signal);
      if (!plan || !(await stillSelected(signal)))
        return { status: 'cancelled' };
      const result = await input.summarize(context, signal);
      if (result.status === 'summary') plan.summary = result.text;
      return result;
    },
    async publish(prefix, summary, signal) {
      const plan = plans.get(signal);
      if (!plan || plan.summary !== summary) return 'prefix_changed';
      plans.delete(signal);
      const { generation, previous, planned } = plan;
      return storage.publishPromptCheckpoint(
        {
          ...route,
          prefix,
          payloadKind: 'local_summary',
          payload: summary,
          createdAt: (input.now?.() ?? new Date()).toISOString(),
        },
        signal,
        { generation, previous, tail: plannedTail(planned, prefix.count) },
      );
    },
  };
}
