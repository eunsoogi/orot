import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { bindCanonicalEvidenceOwner } from '../../../storage/canonicalEvidenceOwner';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { installNativeModule } from '../../../../test-support/installNativeModule';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { seedDensePatternObservations } from '../../../routes/overview/testSupport/seedDensePatternObservations';
import { prepareReportDatabase } from '../testSupport/dailyReportFailureStageFixtures';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import { prepareSyntheticReportWire } from '../testSupport/anthropicReportSurfaceWire';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../testSupport/featureServiceFixtures';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);
jest.mock('../../../providers/apiKey/nativeApiHttpStream', () =>
  require('../testSupport/anthropicReportSurfaceWire').syntheticReportStreamModule(),
);

const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const modelId = 'claude-synthetic-pattern';
const model = { providerId: vendor.id, modelId };
const details = {
  status: 200,
  json: syntheticAnthropicModel(modelId, {
    max_input_tokens: 64_000,
    max_tokens: 18_765,
  }),
};
const plan = healthPatternPlanFor(
  'body-mass',
  'systolic-pressure',
  'same_civil_day',
  'lower_vs_upper_observed',
)!;
const novel = healthPatternPlanFor(
  'systolic-pressure',
  'body-mass',
  'same_civil_day',
  'lower_vs_upper_observed',
)!;
const window = {
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-29T00:00:00.000Z',
  timeZone: 'UTC',
};

test.each(['recommend', 'selected', 'sparse', 'denied', 'metadata'] as const)(
  'stock Pattern %s opens only selected-model metadata on a cold account',
  async mode => {
    const f = openFinalSaveSqlite(true);
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const restore = installNativeModule('ConversationExecutionModule', {
      protectedDataAvailable: async () => true,
      encounterProtectedDataGeneration: async () =>
        'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc',
      addListener() {},
      removeListeners() {},
    });
    const controller = new AbortController();
    let sessions: ReturnType<typeof createConversationSessions> | undefined;
    try {
      await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
      await providerSelectionStore.save(model);
      await prepareReportDatabase(f.database);
      if (mode !== 'sparse')
        await seedDensePatternObservations(
          createRecordRepository(f.database),
          new Date(window.toExclusive),
          1,
          'dense',
        );
      bindCanonicalEvidenceOwner(() => f.database);
      const http = prepareSyntheticReportWire(
        mode === 'metadata' ? { status: 401, json: {} } : details,
        undefined,
        JSON.stringify({
          type: 'result',
          value:
            mode === 'recommend'
              ? {
                  plans: [
                    {
                      exposure: novel.exposure,
                      outcome: novel.outcome,
                      alignment: novel.alignment,
                      group: novel.group,
                    },
                  ],
                }
              : { presentation: 'difference-first' },
          ...(mode === 'recommend' ? { citations: [] } : {}),
        }),
      );
      const consent = dailyTestConsent(async () =>
        mode === 'denied'
          ? ('renewal_required' as const)
          : ('authorized' as const),
      );
      const { authorize } = consent;
      markSettingsOnlyExecutionConsent(consent);
      const services = createAiFeatureServices(consent, {
        loadLocalData: async () => localData([]).data,
        selectedAi: {
          loadReportApiKeyOption: (descriptor, choice, options) =>
            loadReportApiKeyOption(descriptor, choice, {
              ...options,
              transport: http.transport,
            }),
        },
      });
      const active = {
        signal: controller.signal,
        isCurrent: () => !controller.signal.aborted,
      };
      if (mode === 'recommend' || mode === 'sparse') {
        if (
          !services.readCommittedHealthPatternSummary ||
          !services.recommendHealthPatterns
        )
          throw Error('Expected both native Pattern selection ports');
        const summary = await services.readCommittedHealthPatternSummary({
          window,
          ...active,
        });
        if (summary.status !== 'ready')
          throw Error('Stock Pattern summary unavailable');
        const plans = await services.recommendHealthPatterns({
          summary,
          ...active,
        });
        if (mode === 'recommend')
          expect(plans.map(x => x.id)).toContain(novel.id);
        else expect(plans.every(p => p.id !== novel.id)).toBe(true);
      } else {
        const storage = createConversationArtifactStorage(f.database);
        const id = 'cold-pattern-owned';
        await storage.createSession(id, await storage.currentGeneration());
        await initializeMemoryOnlyTempStore(f.database);
        sessions = createConversationSessions({
          continuousSession: async () => ({
            id,
            version: 0,
            updatedAt: window.toExclusive,
            model,
          }),
          retention: createConversationSessionRetention({
            openStorage: async () => storage,
            createId: () => 'cold-pattern-turn',
            now: () => window.toExclusive,
          }),
          restoreSession: async () => [],
        });
        sessions.setRootConversationVisible(true);
        await sessions.synchronizeModel();
        const owner = await services.healthPatternRoute?.acquire({
          store: sessions,
          ...active,
          retire: () => controller.abort(),
        });
        if (!owner) throw Error('Missing actual stock Pattern authority');
        const result = await owner.launch(
          { plan, question: '합성 체중과 혈압 비교' },
          window,
          { weeks: 4, ...active },
        );
        if (mode === 'metadata')
          expect(result).toEqual({
            status: 'model-unavailable',
            providerErrorCode: 'authentication_required',
          });
        else
          expect(result.status).toBe(mode === 'selected' ? 'ready' : 'denied');
        if (result.status === 'ready') {
          expect(result.references.length).toBeGreaterThan(1);
          await expect(
            owner.readSource(
              result,
              result.references[0]!,
              active.isCurrent,
              active.signal,
            ),
          ).resolves.toMatchObject({ status: 'available' });
        }
        expect(await storage.listCompletionIdentities()).toHaveLength(
          mode === 'selected' ? 1 : 0,
        );
      }
      const catalog = http.requests.filter(wire => wire.method === 'GET');
      const messages = [
        ...http.requests.filter(wire => wire.method === 'POST'),
        ...http.streams,
      ];
      expect(catalog.map(wire => [wire.url, wire.body])).toEqual(
        mode === 'sparse'
          ? []
          : [['https://api.anthropic.com/v1/models/' + modelId, undefined]],
      );
      expect(messages.map(wire => JSON.parse(wire.body!).model)).toEqual(
        mode === 'selected' || mode === 'recommend' ? [modelId] : [],
      );
      if (mode === 'selected') {
        expect(JSON.parse(messages[0]!.body!).max_tokens).toBe(18_765);
        expect(messages[0]!.body!).not.toContain(
          'Return every supplied evidenceId',
        );
      }
      expect(authorize).toHaveBeenCalledTimes(
        mode === 'sparse' || mode === 'metadata' ? 0 : 1,
      );
    } finally {
      controller.abort();
      sessions?.dispose();
      bindCanonicalEvidenceOwner(() => undefined);
      await providerSelectionStore.clear();
      restore();
      AppState.currentState = phase;
      f.close();
    }
  },
);
