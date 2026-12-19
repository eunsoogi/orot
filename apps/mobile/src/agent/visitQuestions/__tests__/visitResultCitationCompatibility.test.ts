import { mockKeychain } from '../../../providers/apiKey/testSupport/mockApiKeychain';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  makeProvider,
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { localVoiceModel } from '../../../voiceSettings/voiceModels';
import {
  streamFrame,
  streamKey,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import type {
  ApiHttpRequest,
  ApiHttpStreamTransport,
} from '../../../providers/apiKey/apiKeyProviderTypes';

type ResultFixture = {
  citations?: unknown;
  value: {
    questions: Array<{
      kind?: string | null;
      rationale?: string;
      evidenceIds?: string[];
      priority?: 'routine';
      clarificationId?: string;
    }>;
  };
};
const cases = [
  ['provided', 'ready'],
  ['two-id-partial', 'ready'],
  ['unused-current-id', 'rejected_output'],
  ['only-kind-omitted', 'ready'],
  ['only-mirror-omitted', 'ready'],
  ['both-omitted', 'ready'],
  ['ordinary-visit', 'ready'],
  ['bad-json', 'unavailable'],
  ['bad-kind', 'unavailable'],
  ['null-mirror', 'unavailable'],
  ['wrong-explicit-citation', 'rejected_output'],
  ['duplicate-mirror', 'rejected_output'],
  ['empty-mirror', 'rejected_output'],
  ['foreign-nested-id', 'rejected_output'],
  ['unsafe-without-mirror', 'rejected_output'],
  ['retired', 'refresh_required'],
  ['declined', 'consent_required'],
] as const;

beforeEach(() => {
  mockKeychain.items.clear();
  mockKeychain.items.set('com.orot.mobile.voice-settings.v1', {
    account: 'voice-settings',
    password: JSON.stringify({
      mode: 'local',
      model: localVoiceModel,
      apiKey: streamKey,
      credentialEpoch: 'a'.repeat(64),
    }),
  });
});
afterEach(() => mockKeychain.items.clear());
const declared = 64_000;
const scenarios = [
  ...cases.flatMap(([mode, expected]) => [
    [mode, expected, undefined] as const,
    [mode, expected, declared] as const,
  ]),
  ['bounded-mixed', 'ready', declared],
  ['bounded-unoffered-id', 'unavailable', declared],
] as const;

test.each(scenarios)(
  'configured external Visit result %s → %s at %s tokens',
  async (mode, expected, contextWindowTokens) => {
    const prepared = preparedContext();
    const [first, completed] = successfulOutputs(
      prepared.initialEvidence,
      prepared.supplementalEvidence,
      prepared.evidence.batch,
    );
    const [{ id, name, arguments: args }] = JSON.parse(first!).toolCalls;
    const final = JSON.parse(completed!) as ResultFixture;
    const question = final.value.questions[0]!;
    if (mode === 'bounded-mixed' || mode === 'bounded-unoffered-id') {
      final.value.questions[2] = {
        kind: 'clarification',
        priority: 'routine',
        clarificationId:
          mode === 'bounded-mixed' ? 'careOptions' : 'never-offered',
      };
      delete question.kind;
      delete final.citations;
    }
    if (['only-kind-omitted', 'both-omitted', 'ordinary-visit'].includes(mode))
      delete question.kind;
    if (
      [
        'only-mirror-omitted',
        'both-omitted',
        'ordinary-visit',
        'foreign-nested-id',
        'unsafe-without-mirror',
        'retired',
      ].includes(mode)
    )
      delete final.citations;
    const twoKnown = mode === 'two-id-partial';
    if (twoKnown) question.evidenceIds = ['evidence-1'];
    if (mode === 'unused-current-id') final.citations = ['evidence-1'];
    if (mode === 'null-mirror') final.citations = null;
    if (mode === 'empty-mirror') final.citations = [];
    if (mode === 'wrong-explicit-citation') final.citations = ['foreign'];
    const mirror = final.citations as string[];
    if (mode === 'duplicate-mirror') final.citations = mirror.concat(mirror);
    if (mode === 'bad-kind') question.kind = 'unsupported';
    if (mode === 'foreign-nested-id') question.evidenceIds = ['foreign'];
    if (mode === 'unsafe-without-mirror')
      question.rationale = '지금 약을 중단하세요.';

    const requests: ApiHttpRequest[] = [];
    let current = true;
    jest
      .mocked(prepared.revalidateEvidence)
      .mockImplementation(async () => current);
    const transport: ApiHttpStreamTransport = async function* (request) {
      const index = requests.push(request);
      const responseId = `synthetic-visit-${index}`;
      yield { type: 'open' };
      yield streamFrame({
        type: 'response.created',
        response: { id: responseId },
      });
      if (mode === 'retired' && index === 2) current = false;
      const output =
        index === 1
          ? [
              {
                type: 'function_call',
                status: 'completed',
                call_id: id,
                name,
                arguments: JSON.stringify(args),
              },
            ]
          : [
              {
                type: 'message',
                role: 'assistant',
                status: 'completed',
                phase: 'final_answer',
                content: [
                  {
                    type: 'output_text',
                    text: mode === 'bad-json' ? '{' : JSON.stringify(final),
                  },
                ],
              },
            ];
      yield streamFrame({
        type: 'response.completed',
        response: { id: responseId, status: 'completed', output },
      });
      yield { type: 'end' };
    };
    // The local Keychain and outgoing HTTP are the only provider stand-ins.
    const { revision } = await voiceSettingsStore.accountStatus();
    const modelId = 'synthetic-responses';
    const adapter = createOpenAiResponsesConversationProvider(
      modelId,
      revision,
      transport,
    )!;
    const provider = {
      ...adapter,
      capabilities: { ...adapter.capabilities, contextWindowTokens },
    };
    const { selection, option } = selectedOption(provider);
    const confirmConsent = jest.fn(async () => mode !== 'declined');
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection: { ...selection, modelId },
      providerOptions: [{ ...option, modelId, contextWindowTokens }],
      recipient: 'synthetic-selected-account',
      confirmConsent,
      directOverview: mode !== 'ordinary-visit',
    });

    expect(result.status).toBe(expected);
    if (mode === 'declined') {
      expect(requests).toHaveLength(0);
      expect(prepared.searchEvidence).not.toHaveBeenCalled();
      return;
    }
    expect(requests).toHaveLength(2);
    expect(confirmConsent).toHaveBeenCalledTimes(2);
    expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
    if (result.status === 'ready') {
      expect(result.questions).toHaveLength(3);
      for (const [index, suggestion] of result.questions.entries()) {
        if (suggestion.kind === 'clarification') {
          expect(mode).toBe('bounded-mixed');
          expect(suggestion.citations).toEqual([]);
        } else {
          expect(suggestion.kind).toBe('confirmed_fact');
          const firstKnown = twoKnown && index === 0;
          const { initialEvidence, supplementalEvidence } = prepared;
          expect(suggestion.citations).toEqual([
            firstKnown ? initialEvidence : supplementalEvidence,
          ]);
        }
      }
      if (mode === 'bounded-mixed')
        expect(result.questions[2]?.kind).toBe('clarification');
      expect(JSON.parse(requests[1]!.body!).model).toBe(modelId);
      for (const { body } of requests)
        expect(body).not.toContain('private-source-');
    } else if (expected === 'unavailable') {
      expect(result).toMatchObject({ providerErrorCode: 'malformed_response' });
    }
  },
);

test('the ordinary portable Visit codec also derives the same authorized source once', async () => {
  const prepared = preparedContext();
  const [call, completed] = successfulOutputs(
    prepared.initialEvidence,
    prepared.supplementalEvidence,
    prepared.evidence.batch,
  );
  const value = JSON.parse(completed!) as ResultFixture;
  delete value.citations;
  const { provider, requests } = makeProvider([call!, JSON.stringify(value)]);
  const { selection, option } = selectedOption(provider);
  const result = await runVisitQuestionWorkflow({
    prepared,
    selection,
    providerOptions: [option],
    confirmConsent: async () => true,
    recipient: 'synthetic-selected-account',
  });
  if (result.status !== 'ready') throw new Error(result.status);
  expect(result.questions.map(question => question.citations)).toEqual(
    Array.from({ length: 3 }, () => [prepared.supplementalEvidence]),
  );
  expect(requests).toHaveLength(2);
});
