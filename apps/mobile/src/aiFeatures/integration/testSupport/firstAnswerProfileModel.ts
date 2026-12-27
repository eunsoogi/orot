import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { appleFoundationModelsNativeBridge } from '../../../providers/apple/nativeBridge';
import * as lookupModule from '../../../storage/dailyReportStorageLookup';
import * as invalidation from '../../../storage/dailyReportInvalidation';
import { window } from './healthContextPersistenceFixture';
import { stockConversationTemplateTransport } from './stockConversationTemplateTransport';
import type { Trace } from './firstAnswerProfileTrace';

function requestEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length) return ids[0];
    }
  }
}

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** Synthetic on-device model for the mounted profile. It answers at once, so
 * its span marks only the model boundary. The turn's intent and grounded
 * answer text can change between the warm-up and the measured turn. */
export function installFirstAnswerModel(trace: Trace) {
  let toolCalls = 0;
  // A prior ordinary turn installs the archive schema in the database file,
  // as on an app that has been used before. Only the next turn is measured.
  let intent: string = 'ordinary';
  let answerText = 'synthetic warm-up answer';
  stockConversationTemplateTransport(
    'apple',
    () => intent,
    ({ messages, tools }) => {
      const source = requestEvidence(messages);
      if (source) {
        const response: JsonObject = {
          type: 'result',
          value: {
            answerKind: 'grounded',
            answer: answerText,
            a2uiFrames: [],
          },
          citations: [source],
        };
        return {
          ...complete(JSON.stringify(response)),
          structuredOutput: response,
        };
      }
      const daily = messages.some(
        message =>
          message.role === 'user' &&
          typeof message.content === 'string' &&
          message.content.startsWith('{') &&
          Array.isArray(JSON.parse(message.content).facts),
      );
      if (daily) return complete('{"type":"result","value":{"indexes":[0]}}');
      if (tools?.some(tool => tool.name === 'local-health-context')) {
        toolCalls++;
        return {
          text: '',
          toolCalls: [
            {
              id: 'synthetic-health-context',
              name: 'local-health-context',
              arguments: { window, topics: ['measurements'] },
            },
          ],
          finishReason: 'tool_calls',
        };
      }
      const review = messages.some(
        item =>
          item.role === 'system' &&
          typeof item.content === 'string' &&
          // The first-reply review and the tool-reply review.
          /Review (?:untrusted strings|an untrusted provisional)/.test(
            item.content,
          ),
      );
      return complete(review ? 'ALLOW' : '기록을 확인할게요.');
    },
  );
  // The synthetic model answers at once; its span is only a boundary.
  const generate = jest.mocked(appleFoundationModelsNativeBridge.generate);
  const generateImpl = generate.getMockImplementation()!;
  generate.mockImplementation((...args) =>
    trace.span('model', () => generateImpl(...args)),
  );
  const stream = jest.mocked(appleFoundationModelsNativeBridge.stream);
  const streamImpl = stream.getMockImplementation()!;
  stream.mockImplementation(async function* (...args) {
    const start = performance.now();
    try {
      yield* streamImpl(...args);
    } finally {
      trace.spans.push({ name: 'model', start, end: performance.now() });
    }
  });
  const lookupFactory = lookupModule.dailyReportStorageLookup;
  jest
    .spyOn(lookupModule, 'dailyReportStorageLookup')
    .mockImplementation((...args) => {
      const lookup = lookupFactory(...args);
      return (...lookupArgs: Parameters<typeof lookup>) =>
        trace.span('lookup:daily-report', () => lookup(...lookupArgs));
    });
  const reproof = invalidation.dailyReportSourcesChanged;
  jest
    .spyOn(invalidation, 'dailyReportSourcesChanged')
    .mockImplementation((...args) =>
      trace.span('lookup:daily-source-reproof', () => reproof(...args)),
    );
  return {
    answerText: () => answerText,
    toolCalls: () => toolCalls,
    measure(nextIntent: string, nextAnswer: string) {
      intent = nextIntent;
      answerText = nextAnswer;
      toolCalls = 0;
    },
  };
}
