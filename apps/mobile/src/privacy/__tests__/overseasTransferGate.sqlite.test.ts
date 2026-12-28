import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  createSettingsConsentAuthorization,
  supportsSettingsConsentScope,
} from '../../agent/execution/settingsConsentAuthorization';
import {
  publicSearchSettingsPermissions,
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../agent/execution/settingsConsentCatalog';
import {
  liveVoiceModelId,
  liveVoiceProviderId,
  liveVoiceRecipient,
} from '../../agent/execution/liveVoiceSettingsIdentity';
import { publicMedicalSearchConsentScope } from '../../agent/execution/inferenceConsentScopes';
import { createPublicWebEvidence } from '../../aiFeatures/integration/publicWebEvidence';
import { createEuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import { searchConsentedMedicalEvidence } from '../../externalMedicalEvidence/searchConsentedMedicalEvidence';
import { t } from '../../i18n';
import { classifyCalendarEvents } from '../../medicalAppointments/classificationWorkflow';
import {
  event,
  input as calendarInput,
  makeProvider,
} from '../../medicalAppointments/testSupport/classificationWorkflowTestFixtures';
import { fetchApiHttpTransport } from '../../providers/apiKey/apiKeyHttp';
import { invokeRecordingTitleModel } from '../../recording/recordingTitleRequest';
import {
  createSettingsConsentStorage,
  type SettingsConsentDomain,
  type SettingsConsentSlot,
} from '../../storage/settingsConsentStorage';
import {
  createUnifiedConsentChoicesStore,
  unifiedConsentChoicesStore,
} from '../../storage/unifiedConsentChoices';
import { createRealtimeSettingsPermission } from '../../voiceConversation/createRealtimeSettingsPermission';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

const originalFetch = globalThis.fetch;
/** Every request of this suite ends here: the only way out of the device. */
const network = jest.fn(async () => {
  throw new Error('Synthetic network');
});
let connection: ReturnType<typeof openSqliteTestDatabase>;
let grants: ReturnType<typeof createSettingsConsentStorage>;

const target = {
  providerId: 'chatgpt-plan:synthetic:synthetic-model',
  modelId: 'synthetic-model',
  recipient: 'Synthetic recipient',
};
const wire = () =>
  fetchApiHttpTransport({
    method: 'POST',
    url: 'https://remote.invalid/v1',
    headers: {},
    body: '{}',
  });
const provider: LanguageModelProvider = {
  ...makeProvider(async () => wire() as never),
  id: target.providerId,
};
const signal = () => new AbortController().signal;

type Path = {
  readonly slot: SettingsConsentSlot;
  readonly domain: SettingsConsentDomain;
  readonly target: typeof target;
  readonly send: (consent: ExecutionConsentPort) => Promise<unknown>;
};
/** The production operation of each external feature, over the synthetic network. */
const paths: Record<string, Path> = {
  'remote model': {
    slot: 'conversation',
    domain: 'model',
    target,
    send: consent =>
      invokeRecordingTitleModel({
        id: 'synthetic-recording',
        selected: {
          status: 'ready',
          provider,
          modelId: target.modelId,
          recipient: target.recipient,
          remoteProcessing: true,
        } as never,
        request: { messages: [{ role: 'user', content: 'Synthetic' }] },
        exact: 'null',
        signal: signal(),
        consent,
        current: () => true,
        confirm: async () => true,
        readSnapshot: async () => null,
        onGrant: jest.fn(),
      }),
  },
  'web search': {
    slot: 'conversation',
    domain: 'public-web',
    target: {
      ...target,
      recipient: t('externalMedicalEvidence.publicSearchRecipient', {
        recipient: target.recipient,
      }),
    },
    send: consent => {
      const web = createPublicWebEvidence({
        selected: {
          provider: {
            id: target.providerId,
            searchPublicWeb: async () => wire() as never,
          },
          modelId: target.modelId,
          recipient: target.recipient,
          remoteProcessing: true,
        },
        consent,
      })!;
      return web.tool.search(
        {
          operationRunId: 'run',
          operationKey: 'key',
          input: { topics: ['blood_pressure'] },
          allowedScope: { sourceKinds: ['external_medical'] },
          resultLimit: 3,
          maxPayloadBytes: 10_000,
          signal: signal(),
        } as never,
        undefined as never,
      );
    },
  },
  'literature search': {
    slot: 'conversation',
    domain: 'medical-search',
    target: {
      providerId: 'europe-pmc',
      modelId: 'public-medical-search',
      recipient: 'Europe PMC',
    },
    send: consent =>
      searchConsentedMedicalEvidence(
        consent,
        createEuropePmcMedicalEvidenceService(),
        'sleep',
        signal(),
      ),
  },
  'external calendar classification': {
    slot: 'calendar',
    domain: 'model',
    target: { ...target, providerId: 'openai-api-decisions' },
    send: consent =>
      classifyCalendarEvents(
        calendarInput([event(0)], {
          provider: { ...provider, id: 'openai-api-decisions' },
          modelId: target.modelId,
          recipient: target.recipient,
          consent,
        }),
      ),
  },
  'external voice': {
    slot: 'voice',
    domain: 'model',
    target: {
      providerId: liveVoiceProviderId,
      modelId: liveVoiceModelId,
      recipient: liveVoiceRecipient,
    },
    send: async consent => {
      const call = createRealtimeSettingsPermission(consent, true);
      if (await call.authorize(liveVoiceModelId, jest.fn())) await wire();
    },
  },
};
const names = Object.keys(paths);

const identity = (path: Path) => ({
  ...path.target,
  authorityGeneration: 'a'.repeat(64),
  credentialEpoch: 'synthetic-epoch',
});
async function storeGrant(path: Path, index = 0) {
  const { slot, domain } = path;
  const token = index.toString(16).padStart(64, '0');
  const permissions =
    domain === 'public-web'
      ? [publicSearchSettingsPermissions.web]
      : domain === 'medical-search'
        ? [publicSearchSettingsPermissions.medical]
        : settingsPermissionsForFeature(slot as never, path.target.providerId);
  await grants.stage(
    slot,
    token,
    {
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity: identity(path),
      permissions,
    },
    domain,
  );
  await grants.activateTogether(slot, [{ token, domain }], () => true);
}
const port = (path: Path) =>
  createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    resolveOwner: async () => ({
      slot: path.slot,
      domain: path.domain,
      identity: identity(path),
      isCurrent: () => true,
    }),
    readGrant: grants.read,
  });
/** How many requests one operation put on the network. */
async function requestsFor(path: Path) {
  network.mockClear();
  await path.send(port(path)).catch(() => undefined);
  return network.mock.calls.length;
}
const storedGrants = () =>
  Promise.all(
    names.map(name => grants.read(paths[name]!.slot, paths[name]!.domain)),
  );
const choose = (overseasTransfer: boolean) =>
  unifiedConsentChoicesStore.choose({ overseasTransfer });
function useStore(version?: string) {
  const store = createUnifiedConsentChoicesStore(connection.database, version);
  jest.spyOn(unifiedConsentChoicesStore, 'read').mockImplementation(store.read);
  jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockImplementation(store.choose);
}

beforeEach(() => {
  connection = openSqliteTestDatabase(':memory:');
  grants = createSettingsConsentStorage(connection.database);
  useStore();
  globalThis.fetch = network as unknown as typeof fetch;
});
afterEach(() => {
  jest.restoreAllMocks();
  globalThis.fetch = originalFetch;
  connection.close();
});

test.each(names)(
  'a %s request needs both the overseas row and its own consent',
  async name => {
    const path = paths[name]!;
    // Neither, then the row alone.
    expect(await requestsFor(path)).toBe(0);
    await choose(true);
    expect(await requestsFor(path)).toBe(0);
    // The stored consent alone, for a row that was never or no longer selected.
    await storeGrant(path);
    await choose(false);
    expect(await requestsFor(path)).toBe(0);
    // Both.
    await choose(true);
    expect(await requestsFor(path)).toBeGreaterThan(0);
  },
);

test('one selection covers every feature and leaves each stored consent as it was', async () => {
  for (const [index, name] of names.entries())
    await storeGrant(paths[name]!, index + 1);
  const before = await storedGrants();
  expect(before).not.toContain(null);
  for (const name of names) expect(await requestsFor(paths[name]!)).toBe(0);
  expect(await storedGrants()).toEqual(before);

  await choose(true);
  for (const name of names)
    expect(await requestsFor(paths[name]!)).toBeGreaterThan(0);
  expect(await storedGrants()).toEqual(before);
});

test('another notice version stops sending until the row is selected again, and keeps the consents', async () => {
  const path = paths['remote model']!;
  await storeGrant(path);
  await choose(true);
  expect(await requestsFor(path)).toBeGreaterThan(0);
  const before = await storedGrants();

  useStore('synthetic-later-notice');
  expect(await requestsFor(path)).toBe(0);
  expect(await storedGrants()).toEqual(before);
  await choose(true);
  expect(await requestsFor(path)).toBeGreaterThan(0);
});

test('an unreadable row sends nothing', async () => {
  const path = paths['remote model']!;
  await storeGrant(path);
  await choose(true);
  jest
    .spyOn(unifiedConsentChoicesStore, 'read')
    .mockRejectedValue(new Error('Synthetic lock'));
  expect(await requestsFor(path)).toBe(0);
});

test('a feature is offered only while its search could be sent', async () => {
  const path = paths['literature search']!;
  await storeGrant(path);
  const supported = () =>
    supportsSettingsConsentScope(port(path), {
      ...path.target,
      operationRunId: 'run',
      remoteProcessing: true,
      consentScope: publicMedicalSearchConsentScope,
      allowedScope: { sourceKinds: ['external_medical'] },
      signal: signal(),
    });
  expect(await supported()).toBe(false);
  await choose(true);
  expect(await supported()).toBe(true);
});
