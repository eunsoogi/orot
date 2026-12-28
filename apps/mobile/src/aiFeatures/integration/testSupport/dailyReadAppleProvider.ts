import { streamFromComplete } from './streamFromComplete';
import type {
  JsonObject,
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
  const issued = new Set<string>();
  const terminal = (indexes: number[]): LanguageModelResponse => ({
    text: JSON.stringify({ type: 'result', value: { indexes } }),
    toolCalls: [],
    finishReason: 'complete',
  });
  streamFromComplete(nativeBridge);
  const generate = jest
    .spyOn(nativeBridge, 'generate')
    .mockImplementation(async (request, _signal, capacity) => {
      expectDailySdkDefault(request, capacity);
      const serialized = serializeAppleRequest(request);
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
        if (mode === 'invalid-source') return terminal([9999]);
        const next: readonly (readonly [string, string, JsonObject])[] = [
          ['local-health-context', 'lookup-1', { topics: ['measurements'] }],
          ['local-personal-records', 'lookup-2', { query: 'appointment' }],
        ];
        const offered =
          mode === 'replay-read' && issued.has('lookup-1')
            ? next[0]
            : next.find(
                ([name, id]) =>
                  !issued.has(id) && serialized.toolNames.includes(name),
              );
        if (offered) {
          const [name, id, args] = offered;
          issued.add(id);
          return {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [{ id, name, arguments: args }],
          };
        }
        return terminal([plan, heart, index]);
      }
      if (serialized.nativeToolResults.length) return terminal([index]);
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
            fact.text.includes('06:00') &&
            !fact.text.includes('Synthetic checkup'),
        )?.index ?? -1;
      const toolName =
        mode === 'write'
          ? 'remember-daily-report'
          : denied
            ? mode
            : 'local-medical-documents';
      const toolArgs: JsonObject =
        toolName === 'local-health-context'
          ? { days: 7 }
          : { query: 'Synthetic checkup' };
      return {
        text: '',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'synthetic-call',
            name: toolName,
            arguments: toolArgs,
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

/** Without a size this is a small reported window without native admission. */
export function selectDailyAppleProvider(nativeContextWindow?: number) {
  streamFromComplete(nativeBridge);
  const option = createAppleSelectionOption(
    'available',
    nativeContextWindow ?? 4096,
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
        arguments: { topics: ['measurements'] },
      },
    ],
  };
}
