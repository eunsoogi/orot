import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import * as selection from '../../../providers/selection/resolveSelectedAiProvider';
import { appleFoundationModelsNativeBridge as nativeBridge } from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
/** The selected SDK receives neither an app output limit nor an app context ceiling. */
export function expectDailySdkDefault(
  request: LanguageModelRequest,
  capacity: number | undefined,
) {
  expect(Object.hasOwn(request, 'maxOutputTokens')).toBe(false);
  expect(capacity).toBeUndefined();
}

// Only the provider response is synthetic. The service constructs and
// serializes the actual request and resolves every index against SQLite.
export function dailyReadAppleProvider(
  mode: string,
  denied: boolean,
  prefix: string,
) {
  let index = -1;
  let heart = -1;
  let plan = -1;
  let quoted = false;
  const generate = jest
    .spyOn(nativeBridge, 'generate')
    .mockImplementation(async (request, _signal, capacity) => {
      expectDailySdkDefault(request, capacity);
      const serialized = serializeAppleRequest(request);
      const count = serialized.nativeToolResults.length;
      if (request.responseFormat?.name === 'DailyDocumentQuoteRanges') {
        const source = request.messages.at(-1);
        if (source?.role !== 'user' || typeof source.content !== 'string')
          throw new Error('Missing approved document.');
        const approved = JSON.parse(source.content).text as string;
        if (!approved.startsWith(prefix)) throw new Error('Wrong document.');
        quoted = true;
        return {
          text: JSON.stringify({
            ranges: [{ start: prefix.length, end: approved.length }],
          }),
          toolCalls: [],
          finishReason: 'complete',
        };
      }
      if (quoted) {
        if (mode === 'invalid-source')
          return {
            text: JSON.stringify({ indexes: [9999] }),
            toolCalls: [],
            finishReason: 'complete',
          };
        // Follow actual app offers: the current observation may already be
        // proven, but a distinct plan read remains eligible.
        const next = [
          ['local-health-context', 'lookup-1', heart],
          ['local-personal-records', 'lookup-2', plan],
        ] as const;
        const offered = next.find(([name]) =>
          serialized.toolNames.includes(name),
        );
        if (offered) {
          const [name, id, readIndex] = offered;
          return {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id, name, arguments: { index: readIndex } }],
          };
        }
        return {
          text: JSON.stringify({ indexes: [plan, heart, index] }),
          toolCalls: [],
          finishReason: 'complete',
        };
      }
      if (mode === 'read' && (count === 1 || count === 2)) {
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'lookup-' + count,
              name:
                count === 1 ? 'local-health-context' : 'local-personal-records',
              arguments: { index: count === 1 ? heart : plan },
            },
          ],
        };
      }
      if (count) {
        return {
          text: JSON.stringify({
            indexes: [plan, heart, mode === 'invalid-source' ? 9999 : index],
          }),
          toolCalls: [],
          finishReason: 'complete',
        };
      }
      const user = request.messages.find(message => message.role === 'user');
      if (user?.role !== 'user' || typeof user.content !== 'string')
        throw new Error('Missing report input.');
      const facts: { text: string; index: number }[] = JSON.parse(
        user.content,
      ).facts;
      index =
        facts.find(fact => fact.text.includes('document_excerpt'))?.index ?? -1;
      heart = facts.find(fact => fact.text.includes('72'))?.index ?? -1;
      plan =
        facts.find(
          fact =>
            fact.index !== heart &&
            fact.index !== index &&
            fact.text.includes('06:00:00') &&
            !fact.text.includes('Synthetic checkup'),
        )?.index ?? -1;
      return {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'synthetic-call',
            name: denied
              ? mode
              : mode === 'write'
                ? 'remember-daily-report'
                : 'local-medical-documents',
            arguments: { index },
          },
        ],
      };
    });

  return {
    generate,
    get indexes() {
      return { index, heart, plan };
    },
  };
}

export function selectDailyAppleProvider(nativeContextWindow?: number) {
  const option = createAppleSelectionOption(
    'available',
    nativeContextWindow,
    nativeContextWindow !== undefined,
  );
  const { provider, modelId } = option;
  jest.spyOn(selection, 'resolveSelectedAiProvider').mockResolvedValue({
    status: 'ready',
    option,
    provider,
    modelId,
    selection: { providerId: provider.id, modelId },
    recipient: 'on-device',
    remoteProcessing: false,
    onDeviceSelectionWitness: {
      isCurrent: () => true,
      subscribe: () => () => {},
    },
  });
}

export function ordinaryDailyBridge(final: LanguageModelResponse) {
  const ordinary = jest.fn(async () => final);
  const bridge = {
    getAvailability: async () => ({ status: 'available' as const }),
    generate: ordinary,
    async *stream() {
      yield { type: 'completed' as const, response: await ordinary() };
    },
    cancel: jest.fn(),
  };
  return { ordinary, bridge };
}

export function singleObservationCall(): LanguageModelResponse {
  return {
    text: '',
    finishReason: 'tool_calls',
    toolCalls: [
      {
        id: 'only',
        name: 'local-health-context',
        arguments: { index: 0 },
      },
    ],
  };
}

/** Finish from an already admitted quotation after a different tool is denied. */
export function settledQuoteThenWrongRead(
  model: ReturnType<typeof dailyReadAppleProvider>,
) {
  const original = model.generate.getMockImplementation()!;
  let stage = 0;
  return async (
    ...args: Parameters<typeof original>
  ): Promise<LanguageModelResponse> => {
    if (++stage < 3) return original(...args);
    const { index, heart } = model.indexes;
    expectDailySdkDefault(args[0], args[2]);
    const wire = serializeAppleRequest(args[0]);
    if (stage === 3) {
      expect(wire.toolNames).toContain('local-personal-records');
      expect(wire.prompt).toContain('exactExcerptQuotes');
      return {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'wrong-after-quote',
            name: 'local-personal-records',
            arguments: { index },
          },
        ],
      };
    }
    expect(stage).toBe(4);
    expect(wire.nativeToolResults.at(-1)).toEqual({
      toolCallId: 'wrong-after-quote',
      result: { status: 'not_executed', reason: 'index_not_offered_for_tool' },
    });
    return {
      text: JSON.stringify({ indexes: [heart, index] }),
      finishReason: 'complete',
      toolCalls: [],
    };
  };
}
