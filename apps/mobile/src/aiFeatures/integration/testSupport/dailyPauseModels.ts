import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { appDataReads } from '../../../conversationTools/appDataReads';
import * as apple from '../../../providers/apple/nativeBridge';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { settingsConsentRepository } from '../../../storage/settingsConsentRepository';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { dailyDocumentQuoteOutput } from '../dailyReportDocumentQuoteStage';
import { createDailyReportService } from '../dailyReportService';
import { cloudConsent, cloudGrant } from './dailySummaryParityFixture';
import { materialConceptWord } from '../materialWords';
import { encodeDailyGraphResult } from './encodeDailyGraphResult';
import { streamFromComplete } from './streamFromComplete';

/** The saved selection and transfer consent. The test file mocks their stores with it. */
export const mockPauseOwner = {
  selection: { providerId: '', modelId: '' },
  selected: true,
  consent: true,
};

export const pauseContextWindow = 32_000;

/** One script for every model: each named read once, then the checked facts. */
function script(reads: readonly string[]) {
  let next = 0;
  return (request: LanguageModelRequest): LanguageModelResponse => {
    const user = request.messages.find(message => message.role === 'user');
    const content = JSON.parse(
      user?.role === 'user' && typeof user.content === 'string'
        ? user.content
        : '{}',
    );
    if (request.responseFormat?.name === dailyDocumentQuoteOutput.name)
      return {
        text: JSON.stringify({ ranges: [{ start: 0, end: 24 }] }),
        toolCalls: [],
        finishReason: 'complete',
      };
    const name = reads[next];
    if (!name)
      return {
        text: encodeDailyGraphResult({
          indexes: [
            content.facts.find((fact: { text: string }) =>
              fact.text.includes(materialConceptWord('heart_rate')),
            ).index,
          ],
        }),
        toolCalls: [],
        finishReason: 'complete',
      };
    next += 1;
    return {
      text: '',
      toolCalls: [
        {
          id: `call-${next}`,
          name,
          arguments: {
            query: name === appDataReads.documents ? 'checkup' : 'linked',
          },
        },
      ],
      finishReason: 'tool_calls',
    };
  };
}

/** The shipping Daily Summary service with the on-device Apple route, or with a
 * synthetic cloud model that has a saved v3 transfer consent. */
export function dailyPauseModel(
  kind: 'on-device' | 'cloud',
  database: SqlDatabase,
  reads: readonly string[] = [],
) {
  const local = kind === 'on-device';
  const reply = script(reads);
  const requests: LanguageModelRequest[] = [];
  /** Every request that reached the model, the opening reply included. */
  const sent: LanguageModelRequest[] = [];
  /** Whether the native document handoff owned each on-device request. */
  const owned: boolean[] = [];
  const answer = async (request: LanguageModelRequest) => {
    sent.push(request);
    // The conversation's opening reply is not a call of the report itself.
    if (!JSON.stringify(request.messages[0]).includes('Daily'))
      return { text: '', toolCalls: [], finishReason: 'complete' as const };
    if (local) owned.push(takeDailyAppleRequest(request) !== undefined);
    requests.push(structuredClone(request));
    return reply(request);
  };
  const option = createAppleSelectionOption(
    'available',
    pauseContextWindow,
    true,
  );
  const provider = new InMemoryFakeLanguageModelProvider({
    id: 'openai-api-decisions',
    capabilities: {
      streaming: false,
      toolCalling: true,
      structuredOutput: true,
      contextWindowTokens: pauseContextWindow,
    },
  });
  if (local) {
    const bridge = apple.appleFoundationModelsNativeBridge;
    jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('1');
    jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
      status: 'available',
      nativeContextAdmission: true,
      contextWindowTokens: pauseContextWindow,
    });
    streamFromComplete(bridge);
    jest.spyOn(bridge, 'generate').mockImplementation(answer);
  } else
    jest.spyOn(provider, 'generate').mockImplementation(async request => ({
      ok: true,
      value: await answer(request),
    }));
  const model = local ? option.provider : provider;
  const modelId = local ? option.modelId : 'synthetic-model';
  const recipient = settingsConsentRecipient(model.id)!;
  const ready = selectedTextProvider(model, !local, modelId, recipient);
  const selected = local
    ? {
        ...ready,
        option,
        onDeviceSelectionWitness: {
          isCurrent: () => mockPauseOwner.selected,
          subscribe: () => () => {},
        },
      }
    : {
        ...ready,
        option: { ...ready.option, contextWindowTokens: pauseContextWindow },
      };
  Object.assign(mockPauseOwner, {
    selection: ready.selection,
    selected: true,
    consent: true,
  });
  const read = jest.fn(async () =>
    local
      ? null
      : cloudGrant({ providerId: model.id, modelId, recipient }, true),
  );
  jest
    .mocked(settingsConsentRepository)
    .mockResolvedValue({ read } as unknown as Awaited<
      ReturnType<typeof settingsConsentRepository>
    >);
  const consent = local
    ? { authorize: jest.fn(async () => 'renewal_required' as const) }
    : cloudConsent(
        model.id,
        modelId,
        recipient,
        true,
        () => mockPauseOwner.consent,
      );
  markSettingsOnlyExecutionConsent(consent);
  const service = createDailyReportService({
    database,
    now: () => '2035-01-01T12:00:00Z',
    createRunId: () => 'synthetic-paused-run',
    resolveSelected: async () => selected,
    openNativeDailyDocumentOwner: dailyDocumentOwner(() => true),
    isWarmDayCurrent: () => true,
    consent,
  });
  return { service, requests, sent, owned, grantRead: read };
}
