import type { LanguageModelRequest, ToolCall } from '@orot/model-runtime';
import type {
  ApiHttpRequest,
  ApiKeyProviderId,
} from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  textFrames,
  textReply,
  toolReply,
} from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import {
  responsesCallItem,
  responsesItemDone,
  responsesTurn,
} from '../../../providers/openAiResponses/testSupport/responsesToolTurn';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import {
  turnText,
  type answersBefore,
} from '../../../storage/testSupport/closedAnswers';
import { materialArchiveData } from '../../../ragConversation/testSupport/expectMaterialArchive';
import type { AiFeatureLocalData } from '../localData';
import { createAiFeatureServices } from '../featureServices';
import { createResearchArtifactDiscovery } from '../researchArtifactDiscovery';
import {
  composerOpeningRoute,
  composerOpeningRoutes,
  type ComposerOpeningTurn,
} from './composerOpeningRoute';
import { installComposerOpeningSelection } from './composerOpeningSelection';

/** Every model that a person can select for a conversation. */
export const selectableModels = [...composerOpeningRoutes, 'openai'] as const;
export type SelectableModel = (typeof selectableModels)[number];
type Reply = (body: string, index: number) => string | ToolCall;
type Loose = Record<string, unknown>;

/** Selects the model as Settings does. The app's resolver, key owner and
 * adapters stay in place; only the endpoint of the model answers for it. */
export async function selectSyntheticModel(
  model: SelectableModel,
  reply: Reply,
  appleWindow?: number,
) {
  const bodies: string[] = [];
  const ask = (body: string) => reply(body, bodies.push(body) - 1);
  const stock = composerOpeningRoute(model, {
    opening: '',
    review: 'ALLOW',
    finalText: '',
    urgency: 'not-urgent',
  });
  const turn = {
    ...stock,
    transport: { ...stock.transport, ...endpoint(stock, ask) },
  } as unknown as ComposerOpeningTurn;
  const { restore, selection } = await installComposerOpeningSelection(
    () => turn,
    appleWindow,
  );
  return { bodies, restore, selection };
}

function endpoint(
  stock: ComposerOpeningTurn,
  ask: (body: string) => string | ToolCall,
): Loose {
  if (stock.kind === 'apple') {
    const answer = (request: LanguageModelRequest) => {
      const next = ask(JSON.stringify(request));
      return typeof next === 'string'
        ? { text: next, toolCalls: [], finishReason: 'complete' }
        : { text: '', toolCalls: [next], finishReason: 'tool_calls' };
    };
    return {
      bridge: {
        getAvailability: async () => ({ status: 'available' }),
        generate: async (request: LanguageModelRequest) => answer(request),
        async *stream(request: LanguageModelRequest) {
          yield { type: 'completed', response: answer(request) };
        },
        cancel() {},
      },
    };
  }
  if (stock.kind === 'plan') {
    let listener: ((event: Loose) => void) | undefined;
    return {
      bridge: {
        subscribe(next: typeof listener) {
          listener = next;
        },
        async startResponse(requestId: string, _id: string, request: object) {
          const next = ask(JSON.stringify(request));
          const text = typeof next === 'string' ? next : '';
          const toolCalls =
            typeof next === 'string'
              ? []
              : [{ ...next, arguments: JSON.stringify(next.arguments) }];
          listener?.({ requestId, type: 'completed', text, toolCalls });
        },
      },
    };
  }
  if (stock.kind === 'responses')
    return {
      async *stream(request: ApiHttpRequest) {
        const next = ask(request.body ?? '');
        if (typeof next !== 'string') {
          const call = responsesCallItem(next);
          yield* responsesTurn('synthetic', [call], [responsesItemDone(call)]);
        } else
          yield* responsesTurn('synthetic', [
            {
              type: 'message',
              id: 'item-message',
              status: 'completed',
              role: 'assistant',
              content: [{ type: 'output_text', text: next }],
            },
          ]);
      },
    };
  const vendor = stock.transport.provider.id as ApiKeyProviderId;
  const wire = (request: ApiHttpRequest) => {
    const next = ask(request.body ?? '');
    return typeof next === 'string'
      ? {
          json: textReply(vendor, next),
          frames: textFrames(vendor, [next, '']),
        }
      : toolReply(vendor, next);
  };
  return {
    http: async (request: ApiHttpRequest) => ({
      status: 200,
      json: wire(request).json,
    }),
    async *stream(request: ApiHttpRequest) {
      yield { type: 'open' };
      yield* wire(request).frames.map(streamFrame);
      yield { type: 'end' };
    },
  };
}

type Answers = Awaited<ReturnType<typeof answersBefore>>;

/** The local data of the app over the synthetic database. */
export function closedAnswerData(f: Pick<Answers, 'db' | 'storage'>) {
  const { data } = materialArchiveData(f.db);
  data.openConversationArtifactStorage = async () => f.storage;
  // An answer that cites research is restored through the research catalog.
  data.researchArtifactDiscovery = async () =>
    createResearchArtifactDiscovery(createResearchArtifactStorage(f.db));
  return data;
}

export const conversationServices = (
  f: Answers,
  more: Partial<AiFeatureLocalData> = {},
  consent: Parameters<typeof createAiFeatureServices>[0] = {
    authorize: async () => 'authorized',
  },
) =>
  createAiFeatureServices(consent, {
    loadLocalData: async () => Object.assign(closedAnswerData(f), more),
    externalQueryConsent: { authorize: async () => 'denied' },
    externalEvidence: { search: async () => ({ status: 'empty' }) },
  });

export const conversationAnswer = JSON.stringify({
  type: 'result',
  value: { answerKind: 'conversation', answer: '천만에요!', a2uiFrames: [] },
  citations: [],
});

/** Which of the turns have their question or their answer in the text. */
export const turnsIn = (text: string, ids: readonly string[]) =>
  ids.filter(id => {
    const { question, answer } = turnText(id);
    return text.includes(question) || text.includes(answer);
  });
