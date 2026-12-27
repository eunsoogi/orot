import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import type { ApiHttpRequest } from '../../../providers/apiKey/apiKeyProviderTypes';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import {
  responsesCallItem,
  responsesItemDone,
  responsesOmittedStatusTurn,
  responsesTurn,
  withoutStatus,
} from '../../../providers/openAiResponses/testSupport/responsesToolTurn';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import {
  periodWindow,
  visitHealthFixture,
} from '../testSupport/healthContextFixture';
import { selectedOption } from '../testSupport/workflowFixtures';
import { runVisitQuestionWorkflow } from '../workflow';

const modelId = 'synthetic-responses';
const call = {
  id: 'synthetic-health-read',
  name: 'local-health-context',
  arguments: {
    window: periodWindow,
    topics: ['measurements'],
    detail: 'weekly',
  },
};

connectResponsesAccount();

/** The model can only cite evidence that the admitted local read returned. */
function returnedEvidence(request: ApiHttpRequest): string[] {
  const { input } = JSON.parse(request.body!) as {
    input: { type?: string; call_id?: string; output?: string }[];
  };
  const reply = input.find(
    item => item.type === 'function_call_output' && item.call_id === call.id,
  );
  const result = JSON.parse(reply!.output!);
  return (typeof result === 'string' ? JSON.parse(result) : result).evidenceIds;
}

function finalMessage(evidenceId: string) {
  return {
    type: 'message',
    role: 'assistant',
    status: 'completed',
    phase: 'final_answer',
    content: [
      {
        type: 'output_text',
        text: JSON.stringify({
          type: 'result',
          value: {
            status: 'suggestions',
            questions: [
              {
                kind: 'confirmed_fact',
                questionText: '이 기간의 기록을 진료에서 어떻게 확인할까요?',
                rationale: '기간별 기록을 의료진과 함께 확인할 수 있어요.',
                priority: 'routine',
                evidenceIds: [evidenceId],
              },
            ],
          },
          citations: [evidenceId],
        }),
      },
    ],
  };
}

async function generate(
  fixture: Awaited<ReturnType<typeof visitHealthFixture>>,
  proven: boolean,
) {
  const requests: ApiHttpRequest[] = [];
  const { revision } = await voiceSettingsStore.accountStatus();
  const provider = createOpenAiResponsesConversationProvider(
    modelId,
    revision,
    async function* (request) {
      const turn = `synthetic-visit-${requests.push(request)}`;
      if (requests.length > 1)
        yield* responsesTurn(turn, [
          finalMessage(returnedEvidence(request)[0]!),
        ]);
      else if (proven) yield* responsesOmittedStatusTurn(turn, call);
      else {
        const item = responsesCallItem(call);
        yield* responsesTurn(
          turn,
          [withoutStatus(item)],
          [responsesItemDone({ ...item, arguments: '{}' })],
        );
      }
    },
  )!;
  const { selection, option } = selectedOption(provider);
  const result = await runVisitQuestionWorkflow({
    prepared: fixture.prepared,
    selection: { ...selection, modelId },
    providerOptions: [{ ...option, modelId }],
    recipient: 'synthetic-selected-account',
    confirmConsent: async () => true,
  });
  return { requests, result };
}

test('a Visit read whose terminal omits only item status is generated and saved once', async () => {
  const fixture = await visitHealthFixture();
  try {
    const { requests, result } = await generate(fixture, true);
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    expect(requests).toHaveLength(2);
    expect(result.questions).toHaveLength(1);
    await fixture.save({ questions: result.questions });
    const saved = await fixture.records.list('visit_question');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      questionText: result.questions[0]!.questionText,
      healthContextSources: [
        { scope: { kind: 'health_context_period', topic: 'measurements' } },
      ],
    });
  } finally {
    fixture.close();
  }
});

test('an unproven Visit read neither runs, repeats nor saves', async () => {
  const fixture = await visitHealthFixture();
  try {
    const { requests, result } = await generate(fixture, false);
    expect(result).toMatchObject({
      status: 'unavailable',
      providerErrorCode: 'malformed_response',
    });
    expect(requests).toHaveLength(1);
    expect(await fixture.records.list('visit_question')).toEqual([]);
  } finally {
    fixture.close();
  }
});
