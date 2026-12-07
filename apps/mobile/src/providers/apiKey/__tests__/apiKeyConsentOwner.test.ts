import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { resolveSettingsConsentOwner } from '../../../agent/execution/settingsConsentOwner';
import { resolveSelectedAiProvider } from '../../../aiFeatures/integration/provider';
import { settingsConsentAuthority } from '../../../storage/settingsConsentAuthority';
import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../../../agent/execution/consentAuthority';
import { createCredentialMutationOwner } from '../../../agent/execution/credentialMutation';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { syntheticKeychain } from '../testSupport/syntheticApiHttp';

const mockKeychain = syntheticKeychain();
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: (...args: never[]) =>
    (mockKeychain.module.getGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  setGenericPassword: (...args: never[]) =>
    (mockKeychain.module.setGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  resetGenericPassword: (...args: never[]) =>
    (mockKeychain.module.resetGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
}));
const mockSelection = createCredentialMutationOwner();
jest.mock('../../selection/keychainSelectionStore', () => ({
  providerSelectionStore: {
    liveWitness: () => mockSelection.capture(),
    subscribeChanges: (listener: () => void) =>
      mockSelection.subscribe(listener),
  },
}));
jest.mock('../../../calendarModelSettings/calendarModelStore', () => ({
  calendarModelStore: {
    liveWitness: () => mockSelection.capture(),
    subscribeChanges: (listener: () => void) =>
      mockSelection.subscribe(listener),
  },
}));
jest.mock('../../../calendarModelSettings/resolveCalendarModel', () => ({
  resolveCalendarModel: jest.fn(),
}));
jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: { load: jest.fn() },
}));
jest.mock('../../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));

const [anthropic, gemini] = apiKeyProviders;
const select = (providerId: string, modelId: string, recipient: string) =>
  jest.mocked(resolveSelectedAiProvider).mockResolvedValue({
    status: 'ready',
    provider: { id: providerId },
    modelId,
    recipient,
    remoteProcessing: true,
  } as Awaited<ReturnType<typeof resolveSelectedAiProvider>>);
const request = (
  providerId: string,
  modelId: string,
  recipient: string,
): OutboundProcessingRequest => ({
  operationRunId: 'synthetic-run',
  providerId,
  modelId,
  recipient,
  remoteProcessing: true,
  consentScope: {
    purpose: 'record_conversation',
    policyVersion: 'local-records-v1',
    dataCategories: ['conversation'],
  },
  allowedScope: { sourceKinds: ['personal_record'] },
  payload: { messages: [{ role: 'user', content: 'Synthetic request' }] },
  signal: new AbortController().signal,
});

beforeEach(async () => {
  let persisted: ConsentAuthorityState | null = null;
  const authority = createConsentAuthority(
    {
      read: async () => persisted,
      write: async state => {
        persisted = state;
      },
    },
    () => 'b'.repeat(64),
  );
  await authority.activate();
  jest.mocked(settingsConsentAuthority).mockReturnValue(authority);
  mockKeychain.items.clear();
  await apiKeyCredentialStore(anthropic!).saveKey('synthetic-claude-key');
  await apiKeyCredentialStore(gemini!).saveKey('synthetic-gemini-key');
});

test('a Claude grant identity names Anthropic and cannot be claimed for another recipient', async () => {
  select('anthropic-api', 'claude-synthetic', 'Anthropic Claude API');
  const claude = request(
    'anthropic-api',
    'claude-synthetic',
    'Anthropic Claude API',
  );
  const owner = await resolveSettingsConsentOwner(claude);
  const epoch = (await apiKeyCredentialStore(anthropic!).consentCredential())!
    .epoch;
  expect(owner?.identity).toEqual({
    providerId: 'anthropic-api',
    modelId: 'claude-synthetic',
    recipient: 'Anthropic Claude API',
    authorityGeneration: 'b'.repeat(64),
    credentialEpoch: epoch,
  });
  expect(
    await resolveSettingsConsentOwner({
      ...claude,
      recipient: 'Google Gemini API',
    }),
  ).toBeNull();
});

test('switching vendor yields a different identity and old requests lose their owner', async () => {
  select('anthropic-api', 'claude-synthetic', 'Anthropic Claude API');
  const claudeRequest = request(
    'anthropic-api',
    'claude-synthetic',
    'Anthropic Claude API',
  );
  const claude = await resolveSettingsConsentOwner(claudeRequest);
  select('gemini-api', 'gemini-synthetic', 'Google Gemini API');
  expect(await resolveSettingsConsentOwner(claudeRequest)).toBeNull();
  const google = await resolveSettingsConsentOwner(
    request('gemini-api', 'gemini-synthetic', 'Google Gemini API'),
  );
  expect(google?.identity.recipient).toBe('Google Gemini API');
  expect(google?.identity.credentialEpoch).not.toBe(
    claude?.identity.credentialEpoch,
  );
});

test('replacing or removing the vendor key invalidates the live owner immediately', async () => {
  select('gemini-api', 'gemini-synthetic', 'Google Gemini API');
  const owner = await resolveSettingsConsentOwner(
    request('gemini-api', 'gemini-synthetic', 'Google Gemini API'),
  );
  const invalidated = jest.fn();
  owner!.subscribeInvalidation!(invalidated);
  expect(owner!.isCurrent()).toBe(true);
  await apiKeyCredentialStore(gemini!).saveKey('synthetic-gemini-key-2');
  expect(invalidated).toHaveBeenCalled();
  expect(owner!.isCurrent()).toBe(false);
  await apiKeyCredentialStore(gemini!).removeKey();
  expect(
    await resolveSettingsConsentOwner(
      request('gemini-api', 'gemini-synthetic', 'Google Gemini API'),
    ),
  ).toBeNull();
});
