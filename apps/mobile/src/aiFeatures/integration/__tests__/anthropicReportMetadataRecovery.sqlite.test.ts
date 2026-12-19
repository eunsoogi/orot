import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  loadApiKeyCatalogOptions,
  loadSavedApiKeyOption,
} from '../../../providers/apiKey/apiKeySelectionOptions';
import type { ApiHttpRequest } from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { dailyReportFailureMessage } from '../dailyReportFailurePresentation';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import { createDailyReportService } from '../dailyReportService';
import {
  prepareReportDatabase,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);
const mockRequests: ApiHttpRequest[] = [];
jest.mock('../../../providers/apiKey/nativeApiHttpStream', () => {
  const {
    streamFrame,
    textFrames,
  } = require('../../../providers/apiKey/testSupport/syntheticApiKeyStream');
  return {
    nativeApiHttpStreamTransport: async function* (request: ApiHttpRequest) {
      mockRequests.push(request);
      yield { type: 'open' };
      for (const frame of textFrames(
        'anthropic-api',
        ['{"indexes":[0]}'],
        'complete',
      ))
        yield streamFrame(frame);
      yield { type: 'end' };
    },
  };
});

test('cold legacy capability requires an explicit selected-account refresh before the same report can send', async () => {
  mockRequests.length = 0;
  const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
  const credential = apiKeyCredentialStore(descriptor);
  await credential.saveKey(syntheticAnthropicKey);
  const modelId = 'claude-synthetic-report-only';
  const selection = { providerId: descriptor.id, modelId };
  const selectionStore = {
    load: async () => selection,
    save: jest.fn(),
    clear: jest.fn(),
  };
  const catalog = (max?: number) => ({
    status: 200,
    json: {
      data: [
        syntheticAnthropicModel(modelId, {
          max_input_tokens: 90_000,
          ...(max === undefined ? {} : { max_tokens: max }),
        }),
      ],
      has_more: false,
    },
  });
  const http = syntheticApiHttp(catalog(), catalog(22_345));
  const refreshFromModelSettings = () =>
    loadApiKeyCatalogOptions(descriptor, {
      explicitRefreshProvider: descriptor.id,
      transport: http.transport,
    });
  await refreshFromModelSettings();
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await prepareReportDatabase(connection.database);
    let allow = false;
    const approvedRequests: unknown[] = [];
    const authorize = jest.fn(async ({ payload }: { payload: unknown }) => {
      approvedRequests.push(payload);
      return allow ? ('authorized' as const) : ('renewal_required' as const);
    });
    const run = createDailyReportService({
      database: connection.database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'metadata-recovery',
      resolveSelected: async () => {
        const option = await loadSavedApiKeyOption(
          descriptor,
          selection,
          selectionStore,
          {
            transport: http.transport,
          },
        );
        if (!option)
          throw new Error('Expected selected model in the account catalog.');
        expect(
          option.provider.reportOutputMaximum?.('same-account-wrong-model'),
        ).toBeNull();
        return {
          ...selectedTextProvider(option.provider, true, modelId),
          option,
        };
      },
      consent: { authorize },
    });
    await expect(run(reportRequest())).resolves.toMatchObject({
      status: 'failed',
      code: 'provider_catalog_refresh_required',
    });
    expect(
      dailyReportFailureMessage('provider_catalog_refresh_required', false),
    ).toContain('새로고침');
    expect(
      dailyReportConversationFailure('provider_catalog_refresh_required'),
    ).toEqual({
      status: 'failure',
      kind: 'provider_catalog_refresh_required',
    });
    expect(authorize).not.toHaveBeenCalled();
    expect(mockRequests).toHaveLength(0);
    expect(http.requests).toHaveLength(1);
    await refreshFromModelSettings();
    expect(mockRequests).toHaveLength(0);
    expect(http.requests).toHaveLength(2);
    expect(
      http.requests.every(
        req => req.method === 'GET' && req.body === undefined,
      ),
    ).toBe(true);
    await expect(run(reportRequest())).resolves.toMatchObject({
      status: 'failed',
      code: 'consent_required',
    });
    expect(mockRequests).toHaveLength(0);
    allow = true;
    await expect(run(reportRequest())).resolves.toMatchObject({
      status: 'completed',
    });
    expect(approvedRequests).toEqual([
      expect.objectContaining({ maxOutputTokens: 22_345 }),
      expect.objectContaining({ maxOutputTokens: 22_345 }),
    ]);
    expect(mockRequests.map(req => JSON.parse(req.body!).max_tokens)).toEqual([
      22_345,
    ]);
    expect(http.requests).toHaveLength(2);
    expect(selectionStore.save).not.toHaveBeenCalled();
  } finally {
    connection.close();
  }
});
