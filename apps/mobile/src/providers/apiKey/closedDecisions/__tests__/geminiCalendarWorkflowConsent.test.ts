import { providerProcessingLocation } from '@orot/model-runtime';
import { NativeModules } from 'react-native';
import { calendarClassificationDecisions } from '@orot/domain';
import { createSettingsConsentAuthorization } from '../../../../agent/execution/settingsConsentAuthorization';
import { markSettingsOnlyExecutionConsent } from '../../../../agent/execution/settingsOnlyExecutionConsent';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../../../agent/execution/settingsConsentCatalog';
import { calendarConsentScope } from '../../../../agent/execution/inferenceConsentScopes';
import type { SettingsConsentGrant } from '../../../../agent/execution/settingsConsentGrant';
import { classifyCalendarEvents } from '../../../../medicalAppointments/classificationWorkflow';
import { guardCacheOwner } from '../../../../medicalAppointments/guardCalendarCacheOwner';
import {
  event,
  input,
} from '../../../../medicalAppointments/testSupport/classificationWorkflowTestFixtures';
import { catalogDecisionsModel, geminiDecisionsProvider } from '../identity';
import {
  beginGeminiDecisionCatalogRefresh,
  rememberGeminiDecisionCatalog,
} from '../decisionCatalog';
import { loadCatalogCalendarOption } from '../calendarOption';
import { calendarBatchModel } from '../../../../calendarModelSettings/calendarBatchModel';

jest.mock(
  '../../../../storage/deviceKeychain',
  () =>
    require('../../../../../test-support/keychainMock').syntheticKeychain()
      .module,
);

const epoch = 'a'.repeat(64);
const selected = {
  providerId: geminiDecisionsProvider,
  modelId: catalogDecisionsModel,
} as const;
const recipient = 'Google Gemini API';
const mockKey = jest.fn<Promise<string | null>, [string]>();
let mockKeyCurrent = true;
const mockSubscribe = jest.fn(() => () => {});
jest.mock('../../apiKeyCredentialStore', () => ({
  apiKeyCredentialStore: () => ({
    consentCredential: async () => ({
      epoch: 'a'.repeat(64),
      isCurrent: () => mockKeyCurrent,
      subscribe: mockSubscribe,
    }),
    requestKey: mockKey,
    subscribe: mockSubscribe,
  }),
}));
const post = jest.fn(async (payload: string) => {
  const questions = Object.keys(JSON.parse(payload).questions);
  return JSON.stringify({
    status: 200,
    body: JSON.stringify({
      answers: Object.fromEntries(
        questions.map(name => [
          name,
          {
            type: 'choice',
            choice: 'medical_low',
            confidence: 0.9,
            probabilities: Object.fromEntries(
              calendarClassificationDecisions.map(value => [
                value,
                value === 'medical_low' ? 0.9 : 0.0125,
              ]),
            ),
          },
        ]),
      ),
    }),
  });
});
const cancel = jest.fn();
const legacy = jest.fn();
const identity = {
  ...selected,
  recipient,
  credentialEpoch: epoch,
  authorityGeneration: 'b'.repeat(64),
};
const grant: SettingsConsentGrant = {
  version: 1,
  catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
  identity,
  permissions: [{ ...calendarConsentScope, sourceKinds: ['personal_record'] }],
};
const ownerCredential = {
  epoch,
  isCurrent: () => mockKeyCurrent,
  subscribe: mockSubscribe,
};
beforeEach(async () => {
  jest.clearAllMocks();
  mockKeyCurrent = true;
  mockKey.mockResolvedValue('synthetic-no-network');
  await rememberGeminiDecisionCatalog(ownerCredential, {
    id: catalogDecisionsModel,
    displayName: 'Gemini Decision 2',
  });
  NativeModules.CalendarDecisionsTransport = {
    postGeminiCalendar: post,
    post: legacy,
    postGeminiMealPhotos: legacy,
    cancel,
  };
});
async function setup(
  readGrant: () => Promise<SettingsConsentGrant | null> = async () => grant,
  target: {
    providerId: string;
    modelId: 'gemini-decision-1' | 'gemini-decision-2';
  } = selected,
) {
  let current = true;
  const option = await loadCatalogCalendarOption(
    async () => (current ? target : null),
    target.modelId,
  );
  if (!option) throw new Error('Synthetic option unavailable');
  expect(option.privacyBoundary).toBe('selected-context-remote');
  expect(providerProcessingLocation(option.provider.capabilities)).toBe(
    'remote',
  );
  const consent = createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    readGrant,
    resolveOwner: async () => ({
      slot: 'calendar',
      domain: 'model',
      identity: { ...identity, modelId: target.modelId },
      isCurrent: () => current,
    }),
  });
  markSettingsOnlyExecutionConsent(consent);
  const cacheStarts = jest.fn();
  const options = input([event(0)], {
    provider: option.provider,
    modelId: option.modelId,
    recipient,
    consent,
  });
  return {
    option,
    options: {
      ...options,
      guardProvider: (provider: typeof option.provider) =>
        guardCacheOwner(
          provider,
          {
            async read() {
              return { generation: 7, rows: [] };
            },
            async startIfCurrent(generation, signal, start) {
              if (generation !== 7 || signal.aborted)
                throw new Error('retired');
              cacheStarts();
              return { value: start() };
            },
            async commit() {},
          },
          7,
          options.signal,
        ),
    },
    retire: () => {
      current = false;
    },
    cacheStarts,
  };
}

it('uses the guarded native Decisions port once after exact Calendar grant, preserving cache guard', async () => {
  const s = await setup();
  expect((await s.option.provider.generate({ messages: [] })).ok).toBe(false);
  expect(post).not.toHaveBeenCalled();
  const completed = await classifyCalendarEvents(s.options);
  expect(completed.status).toBe('complete');
  expect(completed.candidates[0]?.classification).toBe('medical');
  expect(s.cacheStarts).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
  expect(mockKey).toHaveBeenCalledWith(epoch);
  expect(legacy).not.toHaveBeenCalled();
});

it('denies no Calendar grant, mismatched model grant, and naked generic providers', async () => {
  for (const record of [
    null,
    { ...grant, identity: { ...identity, modelId: 'generic' } },
  ]) {
    const s = await setup(async () => record);
    expect((await classifyCalendarEvents(s.options)).status).toBe(
      'unavailable',
    );
    expect(s.cacheStarts).not.toHaveBeenCalled();
    expect(
      calendarBatchModel(
        {
          ...s.options,
          provider: { ...s.option.provider },
        },
        'synthetic',
      ),
    ).toBeUndefined();
  }
  expect(post).not.toHaveBeenCalled();
  expect(mockKey).not.toHaveBeenCalled();
});

it.each(['key', 'selection'] as const)(
  'never posts after %s retires at the key await',
  async reason => {
    const s = await setup();
    mockKey.mockImplementationOnce(async () => {
      if (reason === 'selection') s.retire();
      else mockKeyCurrent = false;
      return 'synthetic-no-network';
    });
    expect((await classifyCalendarEvents(s.options)).status).toBe(
      'unavailable',
    );
    expect(s.cacheStarts).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    expect(legacy).not.toHaveBeenCalled();
  },
);

it('dispatches Decision 1 only with its own advertised choice and exact grant', async () => {
  const target = { ...selected, modelId: 'gemini-decision-1' as const };
  const refresh = beginGeminiDecisionCatalogRefresh(ownerCredential);
  refresh.observe({ models: [{ name: 'models/gemini-decision-1' }] });
  await refresh.publish();
  const denied = await setup(async () => grant, target);
  expect((await classifyCalendarEvents(denied.options)).status).toBe(
    'unavailable',
  );
  const authorized = await setup(
    async () => ({
      ...grant,
      identity: { ...identity, modelId: target.modelId },
    }),
    target,
  );
  expect((await classifyCalendarEvents(authorized.options)).status).toBe(
    'complete',
  );
  expect(post).toHaveBeenCalledTimes(1);
  expect(JSON.parse(post.mock.calls[0]![0]).model).toBe(target.modelId);
});
