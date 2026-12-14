import { createEuropePmcEvidenceSearchTool } from '@orot/agent-runtime';
import { publicMedicalQueryConsent } from '../publicMedicalQueryConsent';
import {
  bindMedGemmaMedicalSearchProvider,
  readMedGemmaMedicalSearchProvider,
  readOwnedMedGemmaMedicalConsent,
  resolveOwnedMedGemmaMedicalConsent,
} from '../ownedMedGemmaMedicalConsent';
import { createSettingsConsentAuthorization } from '../settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../settingsConsentCatalog';
import type { LanguageModelProvider } from '@orot/model-runtime';

const mockOwnerSubscribers = new Set<() => void>();
jest.mock('../../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: () => ({
    current: async () => ({ generation: 'synthetic-epoch' }),
    witness: () => () => true,
    subscribe(listener: () => void) {
      mockOwnerSubscribers.add(listener);
      return () => mockOwnerSubscribers.delete(listener);
    },
  }),
}));

function fixture(credentialEpoch = 'medgemma-native-typed-literature-v1') {
  let nativeCurrent = true;
  const listeners = new Set<() => void>();
  const controller = new AbortController();
  const call = {
    operationRunId: 'synthetic-run',
    operationKey: 'synthetic-operation',
    query: 'synthetic literature topic',
  };
  const searchOwner = {
    publishNativePublicResult: () => false,
    owns(search: typeof call) {
      return (
        nativeCurrent &&
        search.operationRunId === call.operationRunId &&
        search.operationKey === call.operationKey &&
        search.query === call.query
      );
    },
    subscribeInvalidation(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const provider = bindMedGemmaMedicalSearchProvider(
    {} as LanguageModelProvider,
    {
      medicalSearchOwner: searchOwner,
      current: () => nativeCurrent,
      subscribe: () => () => {},
    },
    () => true,
  );
  const consent = createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    async resolveOwner(request) {
      const binding = readOwnedMedGemmaMedicalConsent(request);
      return binding
        ? resolveOwnedMedGemmaMedicalConsent(request, binding)
        : null;
    },
    async readGrant() {
      return {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity: {
          providerId: 'europe-pmc',
          modelId: 'public-medical-search',
          recipient: 'Europe PMC',
          authorityGeneration: 'synthetic-epoch',
          credentialEpoch,
        },
        permissions: [
          {
            purpose: 'public_medical_search',
            policyVersion: 'public-query-v1',
            dataCategories: ['medical_search_terms'],
            sourceKinds: ['external_medical'],
          },
        ],
      };
    },
  });
  const publication = {
    provider: 'Europe PMC' as const,
    source: 'MED',
    recordId: 'synthetic-1',
    title: 'Synthetic paper',
    authors: null,
    journal: null,
    publicationDate: null,
    updatedDate: null,
    abstract: 'Synthetic approved excerpt.',
    originalUrl: 'https://europepmc.org/article/MED/synthetic-1',
    retrievedAt: '2026-12-14T00:00:00Z',
  };
  const search = jest.fn(async () => ({
    status: 'available' as const,
    publications: [publication],
  }));
  const tool = createEuropePmcEvidenceSearchTool({
    service: { search },
    consent: publicMedicalQueryConsent(
      consent,
      readMedGemmaMedicalSearchProvider(provider)!,
    ),
  });
  const invoke = (operationKey = call.operationKey) =>
    tool.search({
      operationRunId: call.operationRunId,
      operationKey,
      input: { query: call.query },
      resultLimit: 1,
      maxPayloadBytes: 16_384,
      allowedScope: {
        sourceKinds: ['external_medical'],
        sourceIds: ['europe-pmc'],
      },
      signal: controller.signal,
    });
  return {
    publication,
    search,
    invoke,
    revoke() {
      nativeCurrent = false;
      for (const listener of [...listeners]) listener();
    },
  };
}

test('native same-call scope uses the existing exact consent and canonical excerpt', async () => {
  const f = fixture();
  const result = await f.invoke();
  expect(result).toMatchObject({
    items: [
      {
        evidenceId: 'MED:synthetic-1',
        content: expect.stringContaining('Synthetic approved excerpt.'),
      },
    ],
  });
  expect(f.search).toHaveBeenCalledTimes(1);
});

test('a foreign call or another credential epoch cannot start the lookup', async () => {
  const f = fixture();
  await expect(f.invoke('wrong-call')).resolves.toEqual({
    status: 'consent_required',
  });
  expect(f.search).not.toHaveBeenCalled();
  const foreign = fixture('apple-on-device-selection-v1');
  await expect(foreign.invoke()).resolves.toEqual({
    status: 'consent_required',
  });
  expect(foreign.search).not.toHaveBeenCalled();
});

test('revocation during the admitted call suppresses the late excerpt', async () => {
  const f = fixture();
  f.search.mockImplementationOnce(async () => {
    f.revoke();
    return { status: 'available', publications: [f.publication] };
  });
  await expect(f.invoke()).resolves.toEqual({ status: 'consent_required' });
  expect(f.search).toHaveBeenCalledTimes(1);
});
