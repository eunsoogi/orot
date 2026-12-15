import { Annotation, END, START, StateGraph } from '@langchain/langgraph/web';
import {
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
 * The graph has no checkpointer and no callbacks, so turn text and summaries
 * never reach a LangGraph checkpoint or tracer. The original transcript is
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
  const fallback = (
    read: Loaded,
    reason: ConversationContextFallbackReason,
    summaryRequests: 0 | 1,
  ): ConversationContextResult => ({
    status: 'fallback',
    reason,
    summaryRequests,
    ...verbatimTailFallback(read, ports.fits),
  });
  const graph = new StateGraph(State)
    .addNode('read_session', async () => {
      if (signal.aborted) return { result: cancelled };
      const read = await ports.read(signal);
      if (signal.aborted || read.status === 'cancelled') return { result: cancelled };
      if (read.status === 'owner_changed')
        return { result: { status: 'unavailable', reason: 'owner_changed' } as const };
      return { read };
    })
    .addNode('plan_context', async (state) => {
      const plan = planConversationContext(state.read!, ports.fits);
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
      if (plan.kind === 'fallback') return { plan, result: fallback(state.read!, plan.reason, 0) };
      return { plan };
    })
    .addNode('summarize_prefix', async (state) => {
      const plan = state.plan as Extract<ConversationContextPlan, { kind: 'summarize' }>;
      const outcome = await ports.summarize(plan.input, signal);
      if (signal.aborted) return { result: cancelled };
      if (outcome.status !== 'summary') return { result: fallback(state.read!, outcome.status, 1) };
      // A summary that cannot carry the exact tail within budget is not used.
      if (!ports.fits({ summary: outcome.text, turns: plan.tail }))
        return { result: fallback(state.read!, 'over_budget', 1) };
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
      if (published !== 'published') return { result: fallback(state.read!, 'prefix_changed', 1) };
      return {
        result: {
          status: 'ready',
          mode: 'compacted',
          context: { summary: state.summary!, turns: plan.tail },
          summaryRequests: 1,
        } as const,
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
    { callbacks: [] },
  );
  return final.result ?? cancelled;
}
