import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { installOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import type { ApiHttpRequest } from '../../../providers/apiKey/apiKeyProviderTypes';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { prepareSyntheticReportWire } from './anthropicReportSurfaceWire';
import { encodeDailyGraphResult } from './encodeDailyGraphResult';

export const vendor = apiKeyProviderDescriptor('anthropic-api')!;
export const first = {
  providerId: vendor.id,
  modelId: 'claude-synthetic-report-retired',
};
export const next = {
  providerId: vendor.id,
  modelId: 'claude-synthetic-report-current',
};
const details = (id: string) => ({
  status: 200,
  json: syntheticAnthropicModel(id, {
    max_input_tokens: 64_000,
    max_tokens: 18_765,
  }),
});

/** Only the old model metadata is held. Both routes still use the exact saved
 * selection, provider request builder, credentials and normal authorization. */
export function coldOverviewReportWire() {
  const stale = syntheticApiHttp(details(first.modelId));
  const live = prepareSyntheticReportWire(
    details(next.modelId),
    undefined,
    encodeDailyGraphResult({ indexes: [0] }),
  );
  const release = Promise.withResolvers<void>();
  const load: typeof loadReportApiKeyOption = (descriptor, choice, options) =>
    loadReportApiKeyOption(descriptor, choice, {
      ...options,
      async transport(request, signal) {
        if (!request.url.endsWith('/' + first.modelId))
          return live.transport(request, signal);
        const reply = await stale.transport(request, signal);
        await release.promise;
        return reply;
      },
    });
  return { stale, live, release, load };
}

export function expectSingleReportMetadataGet(
  requests: ApiHttpRequest[],
  modelId: string,
) {
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    method: 'GET',
    url: 'https://api.anthropic.com/v1/models/' + modelId,
  });
  expect(requests[0]?.body).toBeUndefined();
}

/** The host only stands in for one stable, unlocked app window. */
export function installColdOverviewReportScene() {
  const fixture = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => true,
    encounterProtectedDataGeneration: async () =>
      'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc',
  });
  fixture.dailyReportProbe(async () => ({
    status: 'ready',
    window: '00000000-0000-4000-8000-000000000222',
    lock: '00000000-0000-4000-8000-000000000001',
  }));
  return fixture;
}

/** The conversation runs in one active app with its data available. */
export function activeConversationExecution() {
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
    subscribe: () => () => {},
  });
}
