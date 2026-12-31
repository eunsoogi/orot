import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { createSettingsConsentAuthorization } from '../../agent/execution/settingsConsentAuthorization';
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
import { createRealtimeSettingsPermission } from '../../voiceConversation/createRealtimeSettingsPermission';
import { storedOverseasSelection } from './storedOverseasSelection';

const originalFetch = globalThis.fetch;
/** Every request of this suite ends here: the only way out of the device. */
const network = jest.fn(async () => {
  throw new Error('Synthetic network');
});
let selection: ReturnType<typeof storedOverseasSelection>;
let grants: ReturnType<typeof createSettingsConsentStorage>;

export const target = {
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
export const signal = () => new AbortController().signal;

export type Path = {
  readonly slot: SettingsConsentSlot;
  readonly domain: SettingsConsentDomain;
  readonly target: typeof target;
  readonly send: (
    consent: ExecutionConsentPort,
    to: typeof target,
  ) => Promise<unknown>;
};
/** The production operation of each external feature, over the synthetic network. */
export const paths: Record<string, Path> = {
  'remote model': {
    slot: 'conversation',
    domain: 'model',
    target,
    send: (consent, to) =>
      invokeRecordingTitleModel({
        id: 'synthetic-recording',
        selected: {
          status: 'ready',
          provider: { ...provider, id: to.providerId },
          modelId: to.modelId,
          recipient: to.recipient,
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
export const names = Object.keys(paths);

const identity = (path: Path) => ({
  ...path.target,
  authorityGeneration: 'a'.repeat(64),
  credentialEpoch: 'synthetic-epoch',
});
export async function storeGrant(path: Path, index = 0) {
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
export const port = (path: Path) =>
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
export async function requestsFor(
  path: Path,
  observe?: (consent: ReturnType<typeof port>) => void,
) {
  network.mockClear();
  const consent = port(path);
  observe?.(consent);
  await path.send(consent, path.target).catch(() => undefined);
  return network.mock.calls.length;
}
export const storedGrants = () =>
  Promise.all(
    names.map(name => grants.read(paths[name]!.slot, paths[name]!.domain)),
  );

export function openTransferPaths(filename?: string) {
  selection = storedOverseasSelection(filename);
  grants = createSettingsConsentStorage(selection.database);
  globalThis.fetch = network as unknown as typeof fetch;
  return selection;
}
export function closeTransferPaths() {
  jest.restoreAllMocks();
  globalThis.fetch = originalFetch;
  selection.close();
}
