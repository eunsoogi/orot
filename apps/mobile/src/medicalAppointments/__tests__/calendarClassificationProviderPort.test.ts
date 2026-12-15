import { observeConversationGraph } from '../../ragConversation/testSupport/observeConversationGraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { providerSuccess } from '@orot/model-runtime';
import type {
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { classifyCalendarEvents } from '../classificationWorkflow';
import {
  event,
  input,
  stringContent,
} from '../testSupport/classificationWorkflowTestFixtures';

afterEach(() => jest.restoreAllMocks());

/** A test-only adapter that declares only text and structured output. The
 * Calendar feature has no branch for it; it reaches the model through the
 * shared runtime, and every request goes through the LangChain bridge. */
function testStructuredCalendarProvider(
  generate: LanguageModelProvider['generate'],
): LanguageModelProvider {
  return {
    kind: 'language-model',
    id: 'test-structured-calendar-model',
    displayName: 'Test structured calendar model',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: false,
    },
    generate,
  };
}

function structuredResult(request: LanguageModelRequest) {
  const candidates = JSON.parse(stringContent(request.messages[1]) ?? '')
    .candidates as readonly { candidateId: string }[];
  return providerSuccess({
    text: '',
    toolCalls: [],
    finishReason: 'complete' as const,
    structuredOutput: {
      type: 'result',
      value: {
        classifications: candidates.map(candidate => ({
          candidateId: candidate.candidateId,
          decision: candidate.candidateId.endsWith('-1')
            ? 'medical_medium'
            : 'uncertain_medium',
        })),
      },
      citations: candidates.map(candidate => candidate.candidateId),
    },
  });
}

test('a test-only structured-output provider classifies through the LangChain bridge', async () => {
  const route = observeConversationGraph();
  const { model } = route;
  const generate = jest.fn(async (request: LanguageModelRequest) =>
    structuredResult(request),
  );
  const authorize = jest.fn(async () => 'authorized' as const);
  const events = [event(0), event(1)];

  const result = await classifyCalendarEvents(
    input(events, {
      provider: testStructuredCalendarProvider(generate),
      modelId: 'test-structured-model',
      recipient: 'test-recipient',
      consent: { authorize },
    }),
  );

  expect(result.status).toBe('complete');
  // Candidate ids follow batch order, so the first one ends in `-1`.
  expect(result.candidates.map(value => value.classification)).toEqual([
    'medical',
    'uncertain',
  ]);
  expect(authorize).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
  route.expectRoute(['prepareResponder', 'invokeResponder'], 'orot-native');
  expect(model.mock.invocationCallOrder[0]).toBeLessThan(
    generate.mock.invocationCallOrder[0]!,
  );
  const [request] = generate.mock.calls[0]!;
  expect(request.responseFormat?.name).toBe('task_response');
  expect(request.tools ?? []).toEqual([]);
  expect(JSON.stringify(request.messages)).not.toContain('private-calendar-id');
});

test('consent that needs renewal never reaches the test-only provider or the bridge', async () => {
  const model = jest.spyOn(BaseChatModel.prototype, 'invoke');
  const generate = jest.fn(async (request: LanguageModelRequest) =>
    structuredResult(request),
  );

  const result = await classifyCalendarEvents(
    input([event(0)], {
      provider: testStructuredCalendarProvider(generate),
      consent: {
        authorize: jest.fn(async () => 'renewal_required' as const),
      },
    }),
  );

  expect(result.status).toBe('unavailable');
  expect(result.failure?.status).toBe('consent_required');
  expect(generate).not.toHaveBeenCalled();
  expect(model).not.toHaveBeenCalled();
});
