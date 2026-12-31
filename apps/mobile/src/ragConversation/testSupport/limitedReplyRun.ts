import type { MultiAgentResponderStreamEvent } from '@orot/agent-runtime';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type ToolCall,
} from '@orot/model-runtime';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';
import {
  createReportModel,
  isAppleRoute,
  reportRoutes,
  type ReportRoute,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import type { CutReply } from '../../aiFeatures/integration/testSupport/cutReply';
import { runRagConversationTurn } from '../service';
import { evidenceWorkflow, lookup, reply } from './streamedEvidenceFixture';

export const answers = ['after a lookup', 'without a lookup'] as const;
export type Answer = (typeof answers)[number];
export const limitedCases = reportRoutes.flatMap(route =>
  answers.map(answer => ({ route, answer })),
);
export const cited = (answer: Answer) =>
  answer === 'after a lookup' ? ['evidence'] : [];
export const goodReply = (answer: Answer) =>
  (answer === 'after a lookup'
    ? reply('grounded', ['evidence'])
    : reply('conversation', [])
  ).text;

/** The reply to one answer request. `full` fills the window after some text and
 * `refused` is a request that was itself too large. */
export type Attempt = string | ToolCall | CutReply | 'full' | 'refused';

/** One Conversation turn through the shipping service and the real adapter of the
 * route. `attempts` answer the requests that follow the lookup, in order. */
export async function runLimitedTurn(
  route: ReportRoute,
  answer: Answer,
  attempts: readonly Attempt[],
  {
    declared = true,
    contextWindowTokens = declared && isAppleRoute(route) ? 8192 : undefined,
    countsTokens,
    selectedSource,
    analysis,
  }: {
    contextWindowTokens?: number;
    declared?: boolean;
    countsTokens?: boolean;
    /** The turn is about a source that the person attached. */
    selectedSource?: true;
    /** The turn belongs to a conversation about an analysis. */
    analysis?: 'typed question' | 'report';
  } = {},
) {
  const before = answer === 'after a lookup' ? 1 : 0;
  const at = (index: number) => attempts[index - before];
  const scripted = (_body: string, index: number) => {
    if (index < before) return lookup;
    const attempt = at(index);
    // An extra request is a finding, not an endless loop.
    return attempt === undefined || attempt === 'full' || attempt === 'refused'
      ? goodReply(answer)
      : attempt;
  };
  const model = await createReportModel(
    route,
    scripted,
    undefined,
    countsTokens,
  );
  const failure = async () => {
    const attempt = at(model.bodies.length);
    if (attempt !== 'full' && attempt !== 'refused') return;
    // The request still counts, although its reply is replaced here.
    (model.bodies as string[]).push(attempt);
    return attempt;
  };
  const windowFull = () =>
    providerFailure<never>({
      code: 'context_limit',
      message: 'private',
      retryable: false,
    });
  const provider: LanguageModelProvider = {
    ...model.provider,
    generate: async (request, options) =>
      (await failure())
        ? windowFull()
        : model.provider.generate(request, options),
    async *stream(request, options) {
      const attempt = await failure();
      if (!attempt) {
        yield* model.provider.stream!(request, options);
        return;
      }
      if (attempt === 'full')
        yield providerSuccess({ type: 'text_snapshot', text: '{"type":' });
      yield windowFull();
    },
  };
  const { fresh, run, search } = evidenceWorkflow(
    provider,
    before ? 'direct' : 'conversation',
    model.remote,
  );
  const authorize = jest.fn(run.consent.authorize);
  const shown: MultiAgentResponderStreamEvent[] = [];
  const outcome = await runRagConversationTurn(
    {
      ...fresh,
      ...(selectedSource && { selectedSource }),
      ...(analysis && { entryIntent: 'possibilities' as const }),
      ...(analysis === 'typed question' && { authoredCurrentRequest: true }),
      ...(analysis === 'report' && { explicitPossibilityChoice: true }),
      contextWindowTokens,
      loadCurrentEvidence: async () => ({
        batch: run.initialEvidence,
        chunks: [],
      }),
      // These records are synthetic, so no local deletion mark exists to check.
      resolveLocalEvidenceIdentity: reference => ({
        ...reference,
        sourceKind: 'external_medical',
      }),
      workflow: {
        ...fresh.workflow,
        consent: { ...run.consent, authorize },
        execution: { ...run.execution, budget: EVIDENCE_WORKFLOW_BUDGET },
      },
    },
    { onTaskStreamEvent: event => shown.push(event) },
  );
  return {
    outcome,
    shown,
    search,
    authorize,
    bodies: model.bodies,
    /** The requests for the answer itself, without the lookup. */
    asked: model.bodies.slice(before),
    before,
  };
}
