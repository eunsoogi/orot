import { resolveSelectedAiProvider } from '../../selection/resolveSelectedAiProvider';
import { providerSelectionStore } from '../../selection/keychainSelectionStore';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../apiKeySelectionOptions';
import { loadReportApiKeyOption } from '../reportApiKeySelection';
import type { ApiHttpResponse, ApiHttpTransport } from '../apiKeyProviderTypes';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
} from '../testSupport/syntheticApiHttp';

jest.mock(
  '../../../storage/deviceKeychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);

const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const choice = {
  providerId: vendor.id,
  modelId: 'claude-synthetic-inventory-commit',
};
const listUrl = 'https://api.anthropic.com/v1/models?limit=100';
const exactUrl = 'https://api.anthropic.com/v1/models/' + choice.modelId;
const detailBody = {
  status: 200,
  json: syntheticAnthropicModel(choice.modelId, { max_tokens: 12_345 }),
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
  await providerSelectionStore.save(choice);
});
afterEach(() => providerSelectionStore.clear());

test.each([
  ['inventory-started-first', 200],
  ['detail-started-first', 200],
  ['inventory-started-first', 403],
] as const)(
  'report proof cannot cross inventory settlement (%s, %i)',
  async (order, status) => {
    const fullStarted = deferred<void>();
    const detailStarted = deferred<void>();
    const fullResponse = deferred<ApiHttpResponse>();
    const detailResponse = deferred<ApiHttpResponse>();
    const requests: [string, string, string | undefined][] = [];
    const transport: ApiHttpTransport = async request => {
      requests.push([request.method, request.url, request.body]);
      if (request.url === listUrl) {
        fullStarted.resolve();
        return fullResponse.promise;
      }
      if (request.url === exactUrl) {
        detailStarted.resolve();
        return detailResponse.promise;
      }
      throw Error('Unexpected synthetic route');
    };
    const refresh = () =>
      loadApiKeyCatalogOptions(vendor, {
        explicitRefreshProvider: vendor.id,
        transport,
      });
    const detail = () =>
      resolveSelectedAiProvider(
        {
          loadReportApiKeyOption: (descriptor, saved, options) =>
            loadReportApiKeyOption(descriptor, saved, {
              ...options,
              transport,
            }),
        },
        undefined,
        { kind: 'report' },
      );

    let list: ReturnType<typeof refresh>;
    let selected: ReturnType<typeof detail>;
    if (order === 'inventory-started-first') {
      list = refresh();
      await fullStarted.promise;
      selected = detail();
      await detailStarted.promise;
    } else {
      selected = detail();
      await detailStarted.promise;
      list = refresh();
      await fullStarted.promise;
    }
    fullResponse.resolve(
      status === 403
        ? {
            status,
            json: { type: 'error', error: { type: 'permission_error' } },
          }
        : { status, json: { data: [], has_more: false } },
    );
    expect((await list).options).toEqual([]);
    detailResponse.resolve(detailBody);
    await expect(selected).resolves.toEqual({
      status: 'unavailable',
      providerErrorCode: 'credential_unavailable',
    });
    await expect(
      resolveSelectedAiProvider(undefined, undefined, {
        kind: 'report-membership',
      }),
    ).resolves.toEqual({
      status: 'unavailable',
      providerErrorCode: 'provider_unavailable',
    });
    expect(requests).toEqual(
      (order === 'inventory-started-first'
        ? [listUrl, exactUrl]
        : [exactUrl, listUrl]
      ).map(url => ['GET', url, undefined]),
    );
  },
);
