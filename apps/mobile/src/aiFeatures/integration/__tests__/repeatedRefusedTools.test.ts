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
  refusedCall,
  refusedTool,
} from '../../../conversationTools/testSupport/endlessToolCalls';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { limitedConsultedAnswer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { conversationIntentRequests } from '../conversationIntent';
import { runConversationMediaToolTurn } from '../conversationMediaToolTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { textData } from '../testSupport/conversationToolOfferRequests';
import { apple } from '../testSupport/featureServiceFixtures';
import { mediaToolTurnFixture } from '../testSupport/mediaToolTurnFixture';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { selectedPatternServiceFixture } from '../testSupport/selectedPatternServiceFixture';

const mockProtection = jest.fn(async () => true);
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtection,
  ),
);
afterEach(() => jest.restoreAllMocks());

const signal = () => new AbortController().signal;
const result = (value: unknown, citations: readonly string[] = []) =>
  JSON.stringify({ type: 'result', value, citations });
type Model = ReturnType<typeof endlessToolCaller>;

/** The app's own on-device provider, or a synthetic cloud provider. */
function select(where: 'on-device' | 'cloud', model: Model) {
  const { selected, consent } = publicEvidenceFixture();
  if (where === 'cloud') {
    const provider = {
      ...selected.provider,
      generate: model.generate,
      stream: model.stream,
    };
    const { modelId } = selected;
    const window = { contextWindowTokens: 64_000 };
    const option = { ...selected.option, ...window, modelId };
    return {
      consent,
      selected: { ...selected, provider, option: { ...option, provider } },
    };
  }
  const { provider, modelId } = {
    ...apple,
    provider: appleFoundationModelsProvider,
  };
  jest
    .spyOn(provider, 'generate')
    .mockImplementation(request => model.generate(request));
  jest
    .spyOn(provider, 'stream')
    .mockImplementation(request => model.stream(request));
  return {
    consent,
    selected: {
      ...selected,
      provider,
      modelId,
      option: { ...apple, ...onDeviceContextWindow },
      selection: { providerId: provider.id, modelId },
      recipient: 'on-device',
      remoteProcessing: false,
      onDeviceSelectionWitness: {
        isCurrent: () => true,
        subscribe: () => () => {},
      },
    },
  };
}

function conversation(
  where: 'on-device' | 'cloud',
  model: Model,
  entry?: 'possibilities',
) {
  const { selected, consent } = select(where, model);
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
const cases = endlessInputs.flatMap(([input, calls]) =>
  sides.map(where => [input, where, calls] as const),
);

test.each(cases)(
  'Conversation answers a model that repeats a refused tool: %s, %s',
  async (input, where, calls) => {
    const model = endlessToolCaller(input, () =>
      result({ answerKind: 'conversation', answer: 'Synthetic reply.' }),
    );
    await expect(conversation(where, model)).resolves.toMatchObject({
      status: 'answer',
      answer: expect.stringContaining('Synthetic reply.'),
    });
    expectOneFinalStep(model, calls);
  },
);

test.each(cases)(
  'Disease Possibility still reports that no record supports one: %s, %s',
  async (input, where, calls) => {
    const model = endlessToolCaller(input, () =>
      result({ answerKind: 'grounded', answer: limitedConsultedAnswer }),
    );
    const outcome = await conversation(where, model, 'possibilities');
    expect(['insufficient', 'no_evidence']).toContain(outcome.status);
    expectOneFinalStep(model, calls);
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
    const { selected } = select(where, model);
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
    expectOneFinalStep(model, calls);
  },
);

test.each(cases)(
  'Health Pattern answers a model that repeats a refused tool: %s, %s',
  async (input, where, calls) => {
    const f = selectedPatternServiceFixture(where === 'cloud', {
      toolCalling: true,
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
    expectOneFinalStep(model, calls);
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
    let index = 0;
    const next = (withoutTools?: true): MediaToolTurnStep => {
      finals.push(withoutTools);
      if (withoutTools) return { kind: 'answer', text: 'Synthetic reply.' };
      if (++index > 60) throw new Error('The turn has no bound.');
      return {
        kind: 'tool_calls',
        calls: [refusedCall(input, index)],
        continue: async (_results, options) => next(options.withoutTools),
      };
    };
    const start = jest.fn(async (tools: readonly ToolDefinition[]) => {
      expect(tools.map(({ name }) => name)).toContain(refusedTool);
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
  },
);
