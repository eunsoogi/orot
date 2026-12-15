import { Annotation, END, START, StateGraph } from '@langchain/langgraph/web';
import { PrivateGraphCallbacks } from '../langchain/privateCallbacks';
import {
  MIN_VERBATIM_TAIL_TURNS,
  planConversationContext,
  verbatimTailFallback,
  type ConversationContextPlan,
} from './compactionPlan';
import type {
  ConversationCheckpointRead,
  ConversationContextFallbackReason,
  ConversationContextPorts,
  ConversationContextResult,
} from './contracts';

type Loaded = Extract<ConversationCheckpointRead, { turns: unknown } | { status: 'current' }>;

/**
 * Prepares the prompt context for one Conversation request as LangGraph nodes:
 * read the ordered session or its checkpoint, plan against the route budget,
 * summarize at most once, then publish the checked prefix.
 *
 * The graph has no checkpointer and runs with private callbacks that drop
 * inherited and configure-hook handlers, so turn text and summaries never
 * reach a LangGraph checkpoint, callback or tracer. The original transcript is
 * never written; only the app store's derived checkpoint is published.
 */
export async function prepareConversationContext(
  ports: ConversationContextPorts,
  signal: AbortSignal,
): Promise<ConversationContextResult> {
  const State = Annotation.Root({
    read: Annotation<Loaded | null>(),
    plan: Annotation<ConversationContextPlan | null>(),
    summary: Annotation<string | null>(),
    result: Annotation<ConversationContextResult | null>(),
  });
  const cancelled: ConversationContextResult = { status: 'unavailable', reason: 'cancelled' };
  const fallback = async (
    read: Loaded,
    reason: ConversationContextFallbackReason,
    summaryRequests: 0 | 1,
  ): Promise<ConversationContextResult> => ({
    status: 'fallback',
    reason,
    summaryRequests,
    ...(await verbatimTailFallback(read, ports.fits)),
  });
  const unavailable = (read: ConversationCheckpointRead) =>
    signal.aborted || read.status === 'cancelled'
      ? cancelled
      : read.status === 'owner_changed'
        ? ({ status: 'unavailable', reason: 'owner_changed' } as const)
        : null;
  /** A checkpoint stays current when only an uncovered tail turn is deleted,
   * but then its tail is shorter than the latest four turns and its summary
   * covers a turn that must now be sent verbatim. Such a checkpoint is not
   * used: the whole session is read instead, so the latest four remaining
   * turns are recomputed and a new summary covers exactly the turns before. */
  const usable = async (read: ConversationCheckpointRead): Promise<ConversationCheckpointRead> =>
    read.status === 'current' && read.tail.length < MIN_VERBATIM_TAIL_TURNS
      ? ports.readSession(signal)
      : read;
  /** After a summary attempt the first read may be out of date: a turn could
   * have been deleted, withdrawn or invalidated meanwhile. Every result after
   * that point is built from a fresh read so removed text never returns. */
  const settle = async (
    reason: ConversationContextFallbackReason,
  ): Promise<ConversationContextResult> => {
    const fresh = await usable(await ports.read(signal));
    return unavailable(fresh) ?? (await fallback(fresh as Loaded, reason, 1));
  };
  const graph = new StateGraph(State)
    .addNode('read_session', async () => {
      if (signal.aborted) return { result: cancelled };
      const read = await usable(await ports.read(signal));
      if (signal.aborted || read.status === 'cancelled') return { result: cancelled };
      if (read.status === 'owner_changed')
        return { result: { status: 'unavailable', reason: 'owner_changed' } as const };
      return { read };
    })
    .addNode('plan_context', async (state) => {
      const plan = await planConversationContext(
        state.read!,
        ports.fits,
        ports.fitsSummary,
        ports.summaryRoom,
      );
      if (plan.kind === 'use')
        return {
          plan,
          result: {
            status: 'ready',
            mode: plan.mode,
            context: plan.context,
            summaryRequests: 0,
          } as const,
        };
      if (plan.kind === 'fallback')
        return { plan, result: await fallback(state.read!, plan.reason, 0) };
      return { plan };
    })
    .addNode('summarize_prefix', async (state) => {
      const plan = state.plan as Extract<ConversationContextPlan, { kind: 'summarize' }>;
      const outcome = await ports.summarize(plan.input, signal);
      if (signal.aborted) return { result: cancelled };
      if (outcome.status !== 'summary') return { result: await settle(outcome.status) };
      // A summary that cannot carry the exact tail within budget is not used.
      // A bounded step is saved for the next request, but only when it could
      // still travel with the latest four turns once complete: a longer one
      // would block every later step and is discarded like any unusable reply.
      const carried = plan.partial ? plan.tail.slice(-MIN_VERBATIM_TAIL_TURNS) : plan.tail;
      if (!(await ports.fits({ summary: outcome.text, turns: carried })))
        return { result: await settle('over_budget') };
      return { summary: outcome.text };
    })
    .addNode('publish_checkpoint', async (state) => {
      const plan = state.plan as Extract<ConversationContextPlan, { kind: 'summarize' }>;
      const published = await ports.publish(plan.prefix, state.summary!, signal);
      if (signal.aborted || published === 'cancelled') return { result: cancelled };
      if (published === 'owner_changed')
        return { result: { status: 'unavailable', reason: 'owner_changed' } as const };
      // The covered turns changed while summarizing: the summary may hold
      // removed text, so it is discarded rather than sent.
      if (published !== 'published') return { result: await settle('prefix_changed') };
      // Send the tail from a fresh read of the published checkpoint, so a
      // tail turn removed while summarizing is not sent either. The summary is
      // used only while it covers exactly the turns before the latest four:
      // after a tail deletion it would cover a turn that must stay verbatim,
      // so the honest fallback is built from the whole session instead.
      const fresh = await ports.read(signal);
      const stop = unavailable(fresh);
      if (stop) return { result: stop };
      if (
        fresh.status !== 'current' ||
        fresh.payload !== state.summary ||
        fresh.prefix.count !== plan.prefix.count ||
        fresh.tail.length < MIN_VERBATIM_TAIL_TURNS
      ) {
        const latest = await usable(fresh);
        return {
          result: unavailable(latest) ?? (await fallback(latest as Loaded, 'prefix_changed', 1)),
        };
      }
      const context = { summary: state.summary!, turns: fresh.tail };
      // A bounded step is saved for the next request. Its uncovered turns are
      // not yet represented, so this request reports them as omitted.
      if (!(await ports.fits(context)))
        return { result: await fallback(fresh, plan.partial ? 'catching_up' : 'over_budget', 1) };
      return {
        result: { status: 'ready', mode: 'compacted', context, summaryRequests: 1 } as const,
      };
    })
    .addEdge(START, 'read_session')
    .addConditionalEdges('read_session', (s) => (s.result ? END : 'plan_context'), [
      'plan_context',
      END,
    ])
    .addConditionalEdges('plan_context', (s) => (s.result ? END : 'summarize_prefix'), [
      'summarize_prefix',
      END,
    ])
    .addConditionalEdges('summarize_prefix', (s) => (s.result ? END : 'publish_checkpoint'), [
      'publish_checkpoint',
      END,
    ])
    .addEdge('publish_checkpoint', END)
    .compile();
  const final = await graph.invoke(
    { read: null, plan: null, summary: null, result: null },
    // Inherited and configure-hook handlers would see turn text and summaries.
    { callbacks: new PrivateGraphCallbacks() },
  );
  return final.result ?? cancelled;
}
