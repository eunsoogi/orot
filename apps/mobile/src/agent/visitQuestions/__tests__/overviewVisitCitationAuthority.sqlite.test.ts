import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import type {
  ApiHttpRequest,
  ApiHttpStreamTransport,
} from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  streamKey,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../testSupport/overviewCanonicalVisitFixture';
import {
  preparedContext,
  selectedOption,
} from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    accountRevisionMatches: jest.fn(),
    responsesCredentials: jest.fn(),
  },
}));
jest.mock('../../../voiceSettings/voiceConsentIdentity', () => ({
  apiCredentialMutation: { capture: jest.fn(), subscribe: jest.fn() },
}));

const response = (citation: string, citations: string[]) => ({
  type: 'result',
  value: {
    status: 'suggestions',
    questions: [
      {
        kind: 'confirmed_fact',
        questionText:
          '진료 때 수면 기록 중 어떤 부분을 보여 드리면 도움이 될까요?',
        rationale: '기록을 진료에 어떻게 활용할지 알아볼 수 있어요.',
        priority: 'routine',
        evidenceIds: [citation],
      },
    ],
  },
  citations,
});

function responsesProvider(value: ReturnType<typeof response>) {
  jest.mocked(voiceSettingsStore.accountRevisionMatches).mockReturnValue(true);
  jest
    .mocked(voiceSettingsStore.responsesCredentials)
    .mockResolvedValue(streamKey);
  jest.mocked(apiCredentialMutation.capture).mockReturnValue(() => true);
  jest.mocked(apiCredentialMutation.subscribe).mockReturnValue(jest.fn());
  const requests: ApiHttpRequest[] = [];
  const wire: ApiHttpStreamTransport = async function* (req) {
    requests.push(req);
    yield { type: 'open' };
    yield streamFrame({
      type: 'response.created',
      response: { id: 'synthetic-visit' },
    });
    yield streamFrame({
      type: 'response.completed',
      response: {
        id: 'synthetic-visit',
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            status: 'completed',
            phase: 'final_answer',
            content: [{ type: 'output_text', text: JSON.stringify(value) }],
          },
        ],
      },
    });
    yield { type: 'end' };
  };
  const provider = createOpenAiResponsesConversationProvider(
    'gpt-6-luna',
    7,
    wire,
  );
  if (!provider) throw new Error('Synthetic Responses option unavailable');
  const { option } = selectedOption(provider);
  const modelId = 'gpt-6-luna';
  return {
    requests,
    selection: { providerId: provider.id, modelId },
    options: [{ ...option, modelId }],
  };
}

test('direct Overview Apple accepts the exact validated question source when the redundant envelope copy is empty', () =>
  withProtectedVisit(async fixture => {
    const transport = scriptedProvider(() =>
      complete(response('evidence-1', [])),
    );
    const consent = jest.fn(async () => false);
    const result = await runVisitQuestionWorkflow({
      prepared: fixture.prepared,
      selection: transport.selection,
      providerOptions: transport.options,
      generatedTools: passiveTools(),
      request: canonicalVisitRequest,
      directOverview: true,
      confirmConsent: consent,
    });
    expect(result).toMatchObject({
      status: 'ready',
      questions: [
        {
          citations: [
            { locator: { kind: 'health_context_period', topic: 'sleep' } },
          ],
        },
      ],
    });
    expect(consent).not.toHaveBeenCalled();
    expect(transport.requests).toHaveLength(1);
  }));

test.each([
  'complete',
  'missing copy',
  'dated comparison',
  'swapped date',
  'typed request',
  'modified shortcut',
  'invented envelope source',
  'invented question source',
  'denied',
] as const)(
  'direct Overview keeps the selected gpt-6-luna Responses adapter and exact source: %s',
  async mode => {
    const prepared = preparedContext();
    const dated = mode === 'dated comparison' || mode === 'swapped date';
    const records = [
      {
        ...prepared.initialEvidence,
        effectiveTime: '2026-12-13T08:00:00Z',
        content: '합성 혈압 110 mmHg',
      },
      {
        ...prepared.supplementalEvidence,
        effectiveTime: '2026-12-14T08:00:00Z',
        content: '합성 혈압 160 mmHg',
      },
    ];
    const payload = response(
      mode === 'invented question source'
        ? 'synthetic-unoffered'
        : 'evidence-1',
      mode === 'complete'
        ? ['evidence-1']
        : mode === 'invented envelope source'
          ? ['synthetic-unoffered']
          : [],
    );
    if (dated) {
      const candidate = payload.value.questions[0]!;
      candidate.evidenceIds.push('evidence-2');
      candidate.questionText =
        mode === 'swapped date'
          ? '2026-12-13의 혈압 160 mmHg 기록에서 뭘 살펴볼까요?'
          : '2026-12-13 110 mmHg, 2026-12-14 160 mmHg를 진료에서 같이 볼까요?';
    }
    const transport = responsesProvider(payload);
    const consent = {
      authorize: jest.fn(async () =>
        mode === 'denied'
          ? ('renewal_required' as const)
          : ('authorized' as const),
      ),
    };
    const result = await runVisitQuestionWorkflow({
      prepared: dated
        ? {
            ...prepared,
            evidence: {
              ...prepared.evidence,
              batch: {
                ...prepared.evidence.batch,
                items: records,
                coverage: prepared.evidence.batch.coverage.map(row => ({
                  ...row,
                  searchedSourceIds: records.map(item => item.sourceId),
                  returnedCount: records.length,
                })),
              },
            },
          }
        : prepared,
      selection: transport.selection,
      providerOptions: transport.options,
      directOverview: mode !== 'typed request',
      request:
        mode === 'modified shortcut'
          ? canonicalVisitRequest + ' 합성으로 다른 진료 요청'
          : canonicalVisitRequest,
      recipient: 'synthetic-responses-recipient',
      consent,
    });
    if (mode === 'denied') {
      expect(transport.requests).toHaveLength(0);
      expect(result).toMatchObject({ status: 'consent_required' });
      return;
    }
    if (
      mode === 'invented question source' ||
      mode === 'invented envelope source' ||
      mode === 'typed request' ||
      mode === 'modified shortcut' ||
      mode === 'swapped date'
    ) {
      expect(result).toMatchObject({ status: 'rejected_output' });
      return;
    }
    expect(result).toMatchObject({
      status: 'ready',
      questions: [{ citations: dated ? records : [prepared.initialEvidence] }],
    });
    expect(transport.requests).toHaveLength(1);
    expect(JSON.parse(transport.requests[0]!.body!)).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
    });
  },
);
