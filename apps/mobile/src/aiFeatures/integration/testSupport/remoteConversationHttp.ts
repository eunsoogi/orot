import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import type {
  ApiKeyProviderDescriptor,
  ApiHttpRequest,
  ApiHttpResponse,
} from '../../../providers/apiKey/apiKeyProviderTypes';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import {
  loadApiKeyCatalogOptions,
  loadSavedApiKeyOption,
} from '../../../providers/apiKey/apiKeySelectionOptions';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { KeychainProviderSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { rememberTextModel } from '../../../providers/selection/savedTextModel';
import {
  withPromptSessionConnections,
  type PromptSession,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { syntheticConversationMetadata } from './remoteConversationMetadata';
import { createAiFeatureServices } from '../featureServices';
import { localData } from './featureServiceFixtures';
import type { AiFeatureServiceDependencies } from '../featureServiceDependencies';

type Vendor = ApiKeyProviderDescriptor;
export const summaryText = 'Synthetic condensed earlier dialogue.';
/** A measured synthetic window: the whole twenty-turn wire is 25,700 tokens,
 * the four-turn floor is 20,307, and 24,500 leaves room for the summary
 * and the existing planning reserve. No provider window is inferred in product. */
export const smallWindow = 24500;
type Connections = Parameters<typeof withPromptSessionConnections>;
export const withLongTurns = (
  exercise: Connections[0],
  reopen?: Connections[1],
  openConnection?: Connections[2],
) =>
  withPromptSessionConnections(
    exercise,
    reopen,
    openConnection,
    ' word'.repeat(20),
  );
const answer = JSON.stringify({
  type: 'result',
  value: { answerKind: 'conversation', answer: '천만에요!', a2uiFrames: [] },
  citations: [],
});

/** Fixture-only identities that are valid in each vendor's stock capability policy. */
export function remoteConversationFixtureModel(
  vendor: Vendor,
  alternate = false,
) {
  if (vendor.id === 'anthropic-api')
    return alternate ? 'synthetic-b' : 'synthetic-a';
  return alternate ? 'gemini-3.8-flash' : 'gemini-3.6-flash';
}

export function catalogEntry(vendor: Vendor, id: string, limit: unknown) {
  return vendor.id === 'anthropic-api'
    ? {
        data: [
          syntheticAnthropicModel(id, {
            max_tokens: 23_456,
            ...(limit === undefined ? {} : { max_input_tokens: limit }),
          }),
        ],
      }
    : {
        models: [
          {
            name: 'models/' + id,
            supportedGenerationMethods: ['generateContent'],
            ...(limit === undefined ? {} : { inputTokenLimit: limit }),
          },
        ],
      };
}

/** Keep catalog reads separate from sends so any unexpected GET is visible. */
export async function chooseApiModel(
  vendor: Vendor,
  limit: unknown,
  id = remoteConversationFixtureModel(vendor),
) {
  const selectionStore = new KeychainProviderSelectionStore();
  const selection = { providerId: vendor.id, modelId: id };
  const list = syntheticApiHttp({
    status: 200,
    json: catalogEntry(vendor, id, limit),
  });
  const loaded = await loadApiKeyCatalogOptions(vendor, {
    transport: list.transport,
    explicitRefreshProvider: vendor.id,
  });
  expect(list.requests.map(request => request.method)).toEqual(['GET']);
  expect(loaded.state).toEqual({ status: 'ready' });
  expect(loaded.options.map(option => option.modelId)).toEqual([id]);
  await selectionStore.save(selection);
  await rememberTextModel(selectionStore, loaded.options[0]!, () => true);
  return selectionStore;
}

export async function connectTextVendor(vendor: Vendor, limit: unknown) {
  await apiKeyCredentialStore(vendor).saveKey('synthetic-key-' + vendor.id);
  return chooseApiModel(vendor, limit);
}

export function reply(vendor: Vendor, text: string = answer): ApiHttpResponse {
  return {
    status: 200,
    json:
      vendor.id === 'anthropic-api'
        ? {
            type: 'message',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text }],
          }
        : {
            candidates: [
              { finishReason: 'STOP', content: { parts: [{ text }] } },
            ],
          },
  };
}

/** The first data the request sends: the whole envelope, or on an ordered
 * Conversation request its history, reassembled from the append-only blocks
 * (one header, then one per exchange) into the full lists. */
export function postText(request: ApiHttpRequest) {
  const body = JSON.parse(request.body!);
  const segments = body.messages?.[0]?.content ?? body.contents?.[0]?.parts;
  if (typeof segments === 'string')
    return parseConversationTextBlocks([segments]);
  const texts: string[] = (
    body.messages?.[0]?.content ??
    (body.contents ?? []).flatMap(
      (content: { parts: unknown[] }) => content.parts,
    )
  ).map((segment: { text?: string }) => segment.text ?? '');
  return parseConversationTextBlocks(texts);
}

export function parseConversationTextBlocks(texts: readonly string[]) {
  const first = JSON.parse(texts[0]!);
  if (typeof first.historyLayout !== 'string') return first;
  const header = { ...first };
  delete header.historyLayout;
  const previousConversation: unknown[] = [];
  const priorDialogue: unknown[] = [];
  for (const text of texts.slice(1)) {
    let block: Record<string, { messages?: unknown[]; entries?: unknown[] }>;
    try {
      block = JSON.parse(text);
    } catch {
      break;
    }
    const keys = Object.keys(block);
    if (
      !keys.length ||
      keys.some(
        key => key !== 'previousConversation' && key !== 'priorDialogue',
      )
    )
      break;
    previousConversation.push(...(block.previousConversation?.messages ?? []));
    priorDialogue.push(...(block.priorDialogue?.entries ?? []));
  }
  return { ...header, previousConversation, priorDialogue };
}

export function syntheticConversation(
  target: PromptSession,
  replies: readonly (ApiHttpResponse | 'offline')[],
  options: {
    authorize?: ExecutionConsentPort['authorize'];
    /** The whole port, instead of the double that `authorize` replaces. */
    consent?: ExecutionConsentPort;
    data?: AiFeatureServiceDependencies['loadLocalData'];
    ragRunner?: AiFeatureServiceDependencies['ragRunner'];
  } = {},
) {
  const http = syntheticApiHttp(...replies);
  const metadata: ApiHttpRequest[] = [];
  const authorize = jest.fn(
    (request: OutboundProcessingRequest) =>
      options.authorize?.(request) ?? Promise.resolve('authorized' as const),
  );
  const catalog = jest.fn(async () => {
    throw new Error('Unexpected catalog request');
  });
  const selectionStore = new KeychainProviderSelectionStore();
  const services = createAiFeatureServices(options.consent ?? { authorize }, {
    selectedAi: {
      selectionStore,
      loadApiKeyOptions: catalog,
      loadReportApiKeyOption: syntheticConversationMetadata(metadata),
      loadSavedApiKeyOption: (descriptor, selected, store) =>
        loadSavedApiKeyOption(
          {
            ...descriptor,
            capabilities: { ...descriptor.capabilities, streaming: false },
          },
          selected,
          store,
          { transport: http.transport },
        ),
    },
    loadLocalData:
      options.data ??
      (async () => ({
        ...localData([]).data,
        openConversationArtifactStorage: async () => target.storage,
      })),
    ragRunner: options.ragRunner,
    externalQueryConsent: { authorize: async () => 'denied' },
    externalEvidence: { search: async () => ({ status: 'empty' }) },
  });
  return {
    requests: http.requests,
    metadata,
    authorize,
    catalog,
    services,
    send(
      observer: Parameters<typeof services.sendRagMessage>[3] = {},
      signal?: AbortSignal,
    ) {
      return services.sendRagMessage('고마워요.', [], signal, {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: target.session,
        ...observer,
      });
    },
  };
}
