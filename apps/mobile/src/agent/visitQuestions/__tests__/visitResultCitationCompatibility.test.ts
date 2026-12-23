import { connectResponsesAccount } from '../../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  preparedContext,
  selectedOption,
  successfulOutputs,
} from '../testSupport/workflowFixtures';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { streamFrame } from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { createOpenAiResponsesConversationProvider } from '../../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { responsesOmittedStatusTurn } from '../../../providers/openAiResponses/testSupport/responsesToolTurn';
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
  ['unused-current-id', 'ready'],
  ['only-kind-omitted', 'ready'],
  ['only-mirror-omitted', 'ready'],
  ['both-omitted', 'ready'],
  ['ordinary-visit', 'ready'],
  ['omitted-call-status', 'ready'],
  ['bad-json', 'unavailable'],
  ['rate-limited', 'unavailable'],
  ['bad-kind', 'unavailable'],
  ['null-mirror', 'unavailable'],
  ['wrong-explicit-citation', 'rejected_output'],
  ['duplicate-mirror', 'rejected_output'],
  ['empty-mirror', 'ready'],
  ['foreign-nested-id', 'rejected_output'],
  ['unsafe-without-mirror', 'rejected_output'],
  ['retired', 'refresh_required'],
  ['declined', 'consent_required'],
] as const;

connectResponsesAccount();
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
      if (mode === 'rate-limited' && index === 2) {
        yield {
          type: 'httpError',
          status: 429,
          body: 'synthetic private wire detail',
        };
        return;
      }
      const responseId = `synthetic-visit-${index}`;
      if (mode === 'omitted-call-status' && index === 1) {
        yield* responsesOmittedStatusTurn(responseId, {
          id,
          name,
          arguments: args,
        });
        return;
      }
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
    // A wrong citation is asked for once more; this model repeats it.
    const corrected = [
      'wrong-explicit-citation',
      'duplicate-mirror',
      'foreign-nested-id',
    ].includes(mode);
    expect(requests).toHaveLength(corrected ? 3 : 2);
    expect(confirmConsent).toHaveBeenCalledTimes(corrected ? 3 : 2);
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
      expect(result).toMatchObject({
        providerErrorCode:
          mode === 'rate-limited' ? 'rate_limited' : 'malformed_response',
      });
      expect(JSON.stringify(result)).not.toContain(
        'synthetic private wire detail',
      );
    }
  },
);
