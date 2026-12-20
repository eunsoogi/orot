import { mockKeychain } from '../../../providers/apiKey/testSupport/mockApiKeychain';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import type {
  ApiHttpRequest,
  ApiHttpStreamTransport,
} from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  streamKey,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { localVoiceModel } from '../../../voiceSettings/voiceModels';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';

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

const scenarios = [
  ['unrelated-gap', 'ready', 2, undefined, true],
  ['unrelated-gap', 'ready', 2, 64_000, true],
  ['unrelated-gap', 'ready', 2, 64_000, false],
  ['truncated', 'ready', 2, 64_000, true],
  ['valid-optional-clarification', 'ready', 2, 64_000, true],
  ['foreign', 'rejected_output', 2, 64_000, true],
  ['unsafe', 'rejected_output', 2, 64_000, true],
  ['unsupported-value', 'rejected_output', 3, 64_000, true],
  ['stale', 'refresh_required', 2, 64_000, true],
  ['declined', 'consent_required', 0, 64_000, true],
] as const;

test.each(scenarios)(
  'partial-evidence external Visit %s returns %s after %i calls (%s window, structured %s)',
  async (mode, status, calls, contextWindowTokens, structuredOutput) => {
    const current = preparedContext();
    const prepared = {
      ...current,
      evidence: {
        ...current.evidence,
        batch: {
          ...current.evidence.batch,
          coverage: [
            ...current.evidence.batch.coverage,
            {
              sourceKind: 'reviewed_memory' as const,
              searchedSourceIds: [],
              gaps: mode === 'truncated' ? [] : ['Synthetic unrelated gap'],
              truncated: mode === 'truncated',
              returnedCount: 0,
              resultLimit: 5,
            },
          ],
        },
      },
    };
    const [first, complete] = successfulOutputs(
      prepared.initialEvidence,
      prepared.supplementalEvidence,
      prepared.evidence.batch,
    );
    const [tool] = JSON.parse(first!).toolCalls;
    const final = JSON.parse(complete!);
    if (mode === 'valid-optional-clarification')
      final.value.questions[2] = {
        kind: 'clarification',
        priority: 'routine',
        clarificationId: 'careOptions',
      };
    if (mode === 'foreign') final.value.questions[0].evidenceIds = ['foreign'];
    if (mode === 'unsafe')
      final.value.questions[0].rationale = '지금 약을 중단하세요.';
    if (mode === 'unsupported-value')
      final.value.questions[0].rationale = '검사에서 혈압이 343 mmHg였어요.';

    let retained = true;
    jest
      .mocked(prepared.revalidateEvidence)
      .mockImplementation(async () => retained);
    const requests: ApiHttpRequest[] = [];
    const transport: ApiHttpStreamTransport = async function* (request) {
      const ordinal = requests.push(request);
      const id = `synthetic-partial-visit-${ordinal}`;
      if (mode === 'stale' && ordinal === 2) retained = false;
      yield { type: 'open' };
      yield streamFrame({ type: 'response.created', response: { id } });
      const output =
        ordinal === 1
          ? [
              {
                type: 'function_call',
                status: 'completed',
                call_id: tool.id,
                name: tool.name,
                arguments: JSON.stringify(tool.arguments),
              },
            ]
          : [
              {
                type: 'message',
                role: 'assistant',
                status: 'completed',
                phase: 'final_answer',
                content: [{ type: 'output_text', text: JSON.stringify(final) }],
              },
            ];
      yield streamFrame({
        type: 'response.completed',
        response: { id, status: 'completed', output },
      });
      yield { type: 'end' };
    };
    const { connected, revision } = await voiceSettingsStore.accountStatus();
    expect(connected).toBe(true);
    const model = 'synthetic-responses';
    const adapter = createOpenAiResponsesConversationProvider(
      model,
      revision,
      transport,
    )!;
    const provider = {
      ...adapter,
      capabilities: {
        ...adapter.capabilities,
        contextWindowTokens,
        structuredOutput,
      },
    };
    const { selection, option } = selectedOption(provider);
    const confirmConsent = jest.fn(
      async (_request: OutboundProcessingRequest) => mode !== 'declined',
    );
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection: { ...selection, modelId: model },
      providerOptions: [{ ...option, modelId: model, contextWindowTokens }],
      directOverview: true,
      recipient: 'synthetic-selected-account',
      confirmConsent,
    });
    expect(result.status).toBe(status);
    expect(requests).toHaveLength(calls);
    expect(requests.map(request => request.body).join()).not.toContain(
      'private-source-',
    );
    if (mode === 'declined') {
      expect(prepared.searchEvidence).not.toHaveBeenCalled();
      return;
    }
    expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
    if (result.status !== 'ready') return;
    if (!structuredOutput) {
      const finalRequest = JSON.parse(requests[1]!.body!);
      expect(finalRequest.text).toBeUndefined();
      expect(JSON.stringify(finalRequest.input)).toContain('responseSchema');
    }
    expect(confirmConsent).toHaveBeenCalledTimes(2);
    expect(result.questions).toHaveLength(3);
    for (const question of result.questions) {
      if (question.kind === 'clarification') {
        expect(mode).toBe('valid-optional-clarification');
        expect(question.citations).toEqual([]);
      } else
        expect(question.citations).toEqual([prepared.supplementalEvidence]);
    }
  },
);
