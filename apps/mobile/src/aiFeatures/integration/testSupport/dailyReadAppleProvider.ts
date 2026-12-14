import type { LanguageModelResponse } from '@orot/model-runtime';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import * as selection from '../provider';
import { appleFoundationModelsNativeBridge as nativeBridge } from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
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
  const generate = jest
    .spyOn(nativeBridge, 'generate')
    .mockImplementation(async request => {
      const serialized = serializeAppleRequest(request);
      const count = serialized.nativeToolResults.length;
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
      index = facts.find(fact => fact.text.includes(prefix))?.index ?? -1;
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

export function selectDailyAppleProvider() {
  const option = createAppleSelectionOption('available');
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
