import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { MediaToolTurnStep, ToolDefinition } from '@orot/model-runtime';
import { passiveVisitGeneratedTools } from '../../../agent/visitQuestions/testSupport/passiveVisitGeneratedFixture';
import {
  preparedContext,
  successfulOutputs,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import {
  endlessInputs,
  endlessToolCaller,
  expectOneFinalStep,
  expectToolsNamedOnce,
  listedTools,
  refusedCall,
  refusedTool,
} from '../../../conversationTools/testSupport/endlessToolCalls';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  limitedConsultedAnswer,
  sourcedReportResponse,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { conversationIntentRequests } from '../conversationIntent';
import { runConversationMediaToolTurn } from '../conversationMediaToolTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { textData } from '../testSupport/conversationToolOfferRequests';
import { selectEndlessModel } from '../testSupport/endlessModelSelection';
import { mediaToolTurnFixture } from '../testSupport/mediaToolTurnFixture';
import { selectedPatternServiceFixture } from '../testSupport/selectedPatternServiceFixture';
import { pairRows } from '../../../../test-support/pairRows';

const mockProtection = jest.fn(async () => true);
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtection,
  ),
);
const mockRuns: MultiAgentWorkflowOptions<unknown>[] = [];
jest.mock('@orot/agent-runtime', () => {
  const runtime = jest.requireActual<typeof import('@orot/agent-runtime')>(
    '@orot/agent-runtime',
  );
  const run: typeof runtime.runMultiAgentWorkflow = (options, invocation) => {
    mockRuns.push(options as never);
    return runtime.runMultiAgentWorkflow(options, invocation);
  };
  return { ...runtime, runMultiAgentWorkflow: run };
});
afterEach(() => jest.restoreAllMocks());

const signal = () => new AbortController().signal;
const result = (value: unknown, citations: readonly string[] = []) =>
  JSON.stringify({ type: 'result', value, citations });
type Model = ReturnType<typeof endlessToolCaller>;
/** What the last run listed without the tools that only return a declared
 * result in that run, whatever its own data made of the shared list. */
const usable = (model: Model) => {
  const [longest] = model.requests
    .map(listedTools)
    .sort((a, b) => b.length - a.length);
  const refused = mockRuns.at(-1)!.declaredResultTools!.map(({ id }) => id);
  expect(refused).toContain(refusedTool);
  return longest!.filter(id => !refused.includes(id));
};

function conversation(
  where: 'on-device' | 'cloud',
  model: Model,
  entry?: 'possibilities',
) {
  const { selected, consent } = selectEndlessModel(where, model);
  const send = createRagConversationService({
    consent,
    queryConsent: { authorize: async () => 'denied' },
    externalEvidence: { search: jest.fn() },
    loadLocalData: async () => textData(),
    selectedAi: async () => selected as never,
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  });
  return send(
    entry ? conversationIntentRequests[entry] : 'Hello, how is it going?',
    [],
    signal(),
    { inputOrigin: entry ? 'shortcut' : 'composer' },
    entry && { intent: entry, entryKey: 'synthetic' },
  );
}

const sides = ['on-device', 'cloud'] as const;
const cases = [
  ...pairRows(endlessInputs, sides).map(
    ([[input, calls], where]) => [input, where, calls] as const,
  ),
  // The most calls in the smallest context window.
  ['a new input each time', 'on-device', 16] as const,
];

test.each(cases)(
  'Conversation answers a model that repeats a refused tool: %s, %s',
  async (input, where, calls) => {
    const model = endlessToolCaller(input, () =>
      result({ answerKind: 'conversation', answer: 'Synthetic reply.' }),
    );
    const outcome = await conversation(where, model);
    expect(outcome).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining('Synthetic reply.'),
    });
    // The person is shown none of the names.
    expect(JSON.stringify(outcome)).not.toContain('usableTools');
    expectOneFinalStep(model, calls, usable(model));
  },
);

test.each(cases)(
  'Disease Possibility still reports that no record supports one: %s, %s',
  async (input, where, calls) => {
    const model = endlessToolCaller(input, request => {
      const eid = mockRuns.at(-1)?.initialEvidence.items[0]?.evidenceId ?? 'e1';
      return JSON.stringify(
        sourcedReportResponse(
          request,
          { answerKind: 'grounded', answer: limitedConsultedAnswer },
          eid,
        ),
      );
    });
    const outcome = await conversation(where, model, 'possibilities');
    expect(['answer', 'insufficient', 'no_evidence']).toContain(outcome.status);
    expectOneFinalStep(model, calls, usable(model));
  },
);

test.each(cases)(
  'Visit Questions answers a model that repeats a refused tool: %s, %s',
  async (input, where, calls) => {
    const prepared = preparedContext();
    const { initialEvidence, supplementalEvidence, evidence } = prepared;
    const [, answer] = successfulOutputs(
      initialEvidence,
      supplementalEvidence,
      evidence.batch,
    );
    // Only the evidence the request already carried can be cited.
    const model = endlessToolCaller(input, () =>
      answer!.replace(/evidence-\d+/gu, 'evidence-1'),
    );
    const { selected } = selectEndlessModel(where, model);
    await expect(
      runVisitQuestionWorkflow({
        prepared,
        generatedTools: passiveVisitGeneratedTools(),
        selection: selected.selection,
        providerOptions: [selected.option],
        recipient: selected.recipient,
        confirmConsent: async () => true,
      }),
    ).resolves.toMatchObject({ status: 'ready' });
    expectOneFinalStep(model, calls, usable(model));
  },
);

test.each(cases)(
  'Health Pattern answers a model that repeats a refused tool: %s, %s',
  async (input, where, calls) => {
    const f = selectedPatternServiceFixture(where === 'cloud', {
      toolCalling: true,
      // The synthetic fake provider lacks Apple native admission, so the rough
      // char estimator needs extra room to reach the 16-call bound.
      ...(where === 'on-device' ? { contextWindowTokens: 16_384 } : {}),
    });
    const model = endlessToolCaller(input, () =>
      result({ presentation: 'difference-first' }, ['e1']),
    );
    f.generate.mockImplementation(model.generate as never);
    f.prepare();
    await expect(
      f.service.launch(f.question, {
        signal: f.signal,
        isCurrent: f.isCurrent,
      }),
    ).resolves.toMatchObject({ status: 'ready' });
    expectOneFinalStep(model, calls, usable(model));
  },
);

test.each(endlessInputs)(
  'a photo turn answers a model that repeats a refused tool: %s',
  async (input, calls) => {
    const f = mediaToolTurnFixture();
    const media = await f.tools({
      selected: f.selected,
      signal: signal(),
      toolTurns: true,
    });
    const finals: unknown[] = [];
    const results: unknown[] = [];
    let index = 0;
    const next = (withoutTools?: true): MediaToolTurnStep => {
      finals.push(withoutTools);
      if (withoutTools) return { kind: 'answer', text: 'Synthetic reply.' };
      if (++index > 60) throw new Error('The turn has no bound.');
      return {
        kind: 'tool_calls',
        calls: [refusedCall(input, index)],
        continue: async (answered, options) => {
          results.push(answered);
          return next(options.withoutTools);
        },
      };
    };
    const start = jest.fn(async (tools: readonly ToolDefinition[]) => {
      const refused = media!.declaredResultTools!.map(({ id }) => id);
      expect(refused).toContain(refusedTool);
      // The listed tools are the ones that act and the refused ones.
      expect(tools.map(({ name }) => name).sort()).toEqual(
        [...media!.tools.map(({ id }) => id), ...refused].sort(),
      );
      return next();
    });
    await expect(
      runConversationMediaToolTurn({
        media: media!,
        start,
        signal: signal(),
        isCurrent: () => true,
      }),
    ).resolves.toMatchObject({ status: 'answer', text: 'Synthetic reply.' });
    expect(start).toHaveBeenCalledTimes(1);
    expect(index).toBe(calls);
    expect(finals.filter(Boolean)).toEqual([true]);
    expectToolsNamedOnce(
      [results],
      media!.tools.map(({ id }) => id),
    );
  },
);
