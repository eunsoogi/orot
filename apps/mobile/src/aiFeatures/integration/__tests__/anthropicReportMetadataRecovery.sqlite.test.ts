import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../../providers/apiKey/apiKeySelectionOptions';
import type { ApiHttpRequest } from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { resolveSelectedAiProvider } from '../../../providers/selection/resolveSelectedAiProvider';
import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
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

test('the stock Daily report recovers its exact Anthropic metadata without Settings or consent bypass', async () => {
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
  const http = syntheticApiHttp(catalog(), {
    status: 200,
    json: syntheticAnthropicModel(modelId, {
      max_input_tokens: 90_000,
      max_tokens: 22_345,
    }),
  });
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
    const run = service(connection.database, http, authorize, selectionStore);
    // At boot the cache has a verified selected row but no required output maximum.
    // The next report prepares metadata silently, then the original consent still decides.
    await expect(run(reportRequest())).resolves.toMatchObject({
      status: 'failed',
      code: 'consent_required',
    });
    expect(mockRequests).toHaveLength(0);
    expect(
      http.requests.map(request => [request.method, request.url, request.body]),
    ).toEqual([
      ['GET', 'https://api.anthropic.com/v1/models?limit=100', undefined],
      ['GET', 'https://api.anthropic.com/v1/models/' + modelId, undefined],
    ]);
    expect(
      dailyReportFailureMessage('provider_catalog_refresh_required', false),
    ).not.toContain('설정');
    expect(
      dailyReportConversationFailure('provider_catalog_refresh_required'),
    ).toEqual({
      status: 'failure',
      kind: 'provider_catalog_refresh_required',
    });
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

function service(
  database: Parameters<typeof createDailyReportService>[0]['database'],
  http: ReturnType<typeof syntheticApiHttp>,
  authorize: Parameters<
    typeof createDailyReportService
  >[0]['consent']['authorize'],
  selectionStore: NonNullable<
    Parameters<typeof resolveSelectedAiProvider>[0]
  >['selectionStore'],
) {
  return createDailyReportService({
    database,
    now: () => '2035-01-01T12:00:00Z',
    createRunId: () => 'metadata-recovery',
    resolveSelected: (signal, isCurrent) =>
      resolveSelectedAiProvider(
        {
          selectionStore,
          loadReportApiKeyOption: (selected, choice, options) =>
            loadReportApiKeyOption(selected, choice, {
              ...options,
              transport: http.transport,
            }),
        },
        undefined,
        { kind: 'report', signal, isCurrent },
      ),
    consent: { authorize },
  });
}

test.each([
  [401, 'provider_authentication'],
  [403, 'provider_authentication'],
  [429, 'provider_rate_limited'],
  [200, 'provider_response_malformed'],
  [404, 'provider_unavailable'],
] as const)(
  'Daily preserves exact error category for metadata HTTP %i',
  async (status, code) => {
    mockRequests.length = 0;
    const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
    await apiKeyCredentialStore(descriptor).saveKey(syntheticAnthropicKey);
    const modelId = 'claude-synthetic-daily-metadata-failure';
    const selectionStore = {
      load: async () => ({ providerId: descriptor.id, modelId }),
      save: jest.fn(),
      clear: jest.fn(),
    };
    // A 200 with invalid typed limits is malformed, not provider unavailable.
    const http = syntheticApiHttp({ status, json: {} });
    const authorization = jest.fn(async () => 'authorized' as const);
    const connection = openSqliteTestDatabase(':memory:');
    try {
      await prepareReportDatabase(connection.database);
      await expect(
        service(
          connection.database,
          http,
          authorization,
          selectionStore,
        )(reportRequest()),
      ).resolves.toMatchObject({ status: 'failed', code });
      expect(dailyReportConversationFailure(code)).toEqual({
        status: 'failure',
        kind: code,
      });
      expect(dailyReportFailureMessage(code, false)).not.toContain('새로고침');
      expect(authorization).not.toHaveBeenCalled();
      expect(mockRequests).toEqual([]);
      expect(
        http.requests.map(request => [
          request.method,
          request.url,
          request.body,
        ]),
      ).toEqual([
        ['GET', 'https://api.anthropic.com/v1/models/' + modelId, undefined],
      ]);
      expect(selectionStore.save).not.toHaveBeenCalled();
    } finally {
      connection.close();
    }
  },
);
