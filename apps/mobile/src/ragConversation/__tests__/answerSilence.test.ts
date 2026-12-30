import { pairRows } from '../../../test-support/pairRows';
import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import {
  providerFailure,
  type LanguageModelProvider,
  type ProviderErrorCode,
} from '@orot/model-runtime';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';
import {
  createReportModel,
  reportRoutes,
  type ReportRoute,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import {
  SILENCE_MS,
  answerBeforeSilence,
  staySilent,
  throughSilence,
  useVirtualTime,
  type SilentPoint,
} from '../../aiFeatures/integration/testSupport/silentReply';
import { getRagConversationFailureCopy } from '../copy';
import { failureFromWorkflow } from '../outcome';
import {
  evidenceWorkflow,
  lookup,
  reply,
} from '../testSupport/streamedEvidenceFixture';

connectResponsesAccount();
beforeEach(() => useVirtualTime());
afterEach(() => jest.useRealTimers());

const answers = ['after a lookup', 'without a lookup'] as const;
type Answer = (typeof answers)[number];
const cases = reportRoutes.flatMap(route =>
  answers.map(answer => ({ route, answer })),
);
const pairedCases = pairRows(reportRoutes, answers).map(([route, answer]) => ({
  route,
  answer,
}));
const silentCases = pairRows(
  reportRoutes,
  answers.flatMap(answer =>
    (['first', 'middle'] as const).map(silent => ({ answer, silent })),
  ),
).map(([route, row]) => ({ route, ...row }));

/** One production conversation answer over one real adapter. */
async function ask(
  route: ReportRoute,
  answer: Answer,
  {
    silent,
    text,
    failure,
    slowLookup,
  }: {
    silent?: SilentPoint;
    /** Reply with this text instead of a valid answer. */
    text?: string;
    /** End the last request with this failure after the silence. */
    failure?: ProviderErrorCode;
    /** The record lookup itself takes ten minutes. */
    slowLookup?: true;
  } = {},
) {
  const looksUp = answer === 'after a lookup';
  const final =
    text ??
    (looksUp ? reply('grounded', ['evidence']) : reply('conversation', []))
      .text;
  const model = await createReportModel(
    route,
    (_body, index) => (looksUp && index === 0 ? lookup : final),
    silent,
  );
  const last = looksUp ? 2 : 1;
  let calls = 0;
  const failing = async () => {
    await staySilent('first', 'first');
    return providerFailure<never>({
      code: failure!,
      message: 'private',
      retryable: false,
    });
  };
  const { provider: real } = model;
  const provider: LanguageModelProvider = failure
    ? {
        ...real,
        generate: (request, options) =>
          ++calls === last ? failing() : real.generate(request, options),
        async *stream(request, options) {
          if (++calls === last) yield await failing();
          else yield* real.stream!(request, options);
        },
      }
    : real;
  const { run, search } = evidenceWorkflow(
    provider,
    looksUp ? 'direct' : 'conversation',
    model.remote,
  );
  if (slowLookup) {
    const read = search.getMockImplementation()!;
    search.mockImplementation(async (...args) => {
      await staySilent('first', 'first');
      return read(...args);
    });
  }
  const control = new AbortController();
  const shown = jest.fn();
  const work = runMultiAgentWorkflow(
    {
      ...run,
      lookupAnswer: true,
      execution: { ...run.execution, budget: EVIDENCE_WORKFLOW_BUDGET },
    },
    { signal: control.signal, onTaskStreamEvent: shown },
  );
  const state = { settled: false };
  const settle = () => {
    state.settled = true;
  };
  work.then(settle, settle);
  return { work, state, control, shown, model, search, last };
}

/** Let `ms` of virtual time pass while real work continues. */
async function pass(ms: number) {
  for (let step = 0; step < 100; step += 1) {
    await new Promise<void>(resolve => {
      setImmediate(resolve);
    });
    await jest.advanceTimersByTimeAsync(ms / 100);
  }
}

test.each([
  ...cases.map(row => ({ ...row, silent: 'middle' as const })),
  ...silentCases.filter(({ silent }) => silent === 'first'),
])(
  '$route completes an answer $answer when each reply is silent ($silent)',
  async ({ route, answer, silent }) => {
    const { work, model, last, search } = await ask(route, answer, { silent });
    expect(await throughSilence(work)).toMatchObject({
      status: 'result',
      value: { answer: '합성 답변이에요.' },
    });
    // Neither cancelled nor asked again.
    expect(model.bodies).toHaveLength(last);
    expect(search).toHaveBeenCalledTimes(last - 1);
  },
);

test.each(pairedCases)(
  '$route keeps an answer $answer in progress for a day without a reply, and Stop ends it at once',
  async ({ route, answer }) => {
    // The lookup arrives. Only the answer never does.
    answerBeforeSilence(answer === 'after a lookup' ? 1 : 0);
    const { work, state, control, shown, model, last } = await ask(
      route,
      answer,
      { silent: 'never' },
    );
    await pass(86_400_000);
    expect(state.settled).toBe(false);
    const requests = model.bodies.length;
    expect(requests).toBe(last);
    const cancelled = model.cancelled();
    const events = shown.mock.calls.length;
    control.abort();
    // No time passes between Stop and the end.
    const result = await work;
    expect(result).toMatchObject({ status: 'cancelled' });
    expect(model.cancelled()).toBeGreaterThan(cancelled);
    expect(model.bodies).toHaveLength(requests);
    expect(shown).toHaveBeenCalledTimes(events);
  },
);

test.each(silentCases)(
  '$route shows nothing of an answer $answer stopped while it is silent ($silent)',
  async ({ route, answer, silent }) => {
    const { work, control, shown, model } = await ask(route, answer, {
      silent,
    });
    await pass(SILENCE_MS / 2);
    control.abort();
    const result = await work;
    expect(result).toMatchObject({ status: 'cancelled' });
    const requests = model.bodies.length;
    // The late reply is ignored.
    await pass(SILENCE_MS * 2);
    expect(model.bodies).toHaveLength(requests);
    expect(JSON.stringify([result, shown.mock.calls])).not.toContain(
      '합성 답변',
    );
  },
);

test.each(reportRoutes)(
  '%s uses a record lookup that takes ten minutes',
  async route => {
    const { work, model, last } = await ask(route, 'after a lookup', {
      slowLookup: true,
    });
    expect(await throughSilence(work)).toMatchObject({
      status: 'result',
      value: { answer: '합성 답변이에요.' },
    });
    expect(model.bodies).toHaveLength(last);
  },
);

/** Every real cause keeps its own text, also after a long silence. */
const causes = [
  ['provider_unavailable', 'provider_unavailable'],
  ['safety_refusal', 'provider_refused'],
  ['context_limit', 'provider_context_limit'],
] as const;
describe.each(causes)('a real %s failure', (failure, kind) => {
  test.each(
    pairRows(causes, cases)
      .filter(([cause]) => cause[0] === failure)
      .map(([, row]) => row),
  )('still ends an answer $answer on $route', async ({ route, answer }) => {
    const { work } = await ask(route, answer, { failure });
    const result = await throughSilence(work);
    if (result.status === 'result') throw new Error('Expected a failure');
    expect(failureFromWorkflow(result)).toEqual({ status: 'failure', kind });
    expect(getRagConversationFailureCopy(kind)).toMatch(/\S/);
  });
});

test.each(pairedCases)(
  'an invalid answer $answer on $route still fails its check',
  async ({ route, answer }) => {
    const { work } = await ask(route, answer, {
      silent: 'first',
      text: 'not an answer',
    });
    const result = await throughSilence(work);
    if (result.status === 'result') throw new Error('Expected a failure');
    expect(failureFromWorkflow(result)).toMatchObject({ status: 'failure' });
  },
);
