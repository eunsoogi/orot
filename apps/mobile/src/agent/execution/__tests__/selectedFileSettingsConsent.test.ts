import { directPhotoPermission } from '../directPhotoConsentScope';
import {
  selectedFileConsentScopes,
  selectedFilePermissions,
  selectedFileScopePayloads,
} from '../selectedFileConsentScope';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../settingsConsentCatalog';
import {
  parseSettingsConsentGrant,
  settingsGrantCoversRequest,
  type SettingsConsentGrant,
} from '../settingsConsentGrant';
import { alreadyApprovedModelSettings } from '../alreadyApprovedModelSettings';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import type { ProviderSelectionOption } from '../../../providers/selection/types';

function claudeOption(): ProviderSelectionOption {
  const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    modelId: 'claude-sonnet-4-6',
    catalogModel: {
      id: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet',
      directPhoto: true,
    },
    modelDisplayName: 'Claude Sonnet',
    requestKey: async () => 'sk-ant-synthetic',
  });
  return {
    provider,
    modelId: 'claude-sonnet-4-6',
    displayName: 'Claude Sonnet',
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
  } as unknown as ProviderSelectionOption;
}

const identity = {
  providerId: 'anthropic-api',
  modelId: 'claude-sonnet-4-6',
  recipient: 'Anthropic Claude API',
  authorityGeneration: 'gen-1',
  credentialEpoch: 'epoch-1',
} as const;

test('settingsConsentGrant parses and authorizes conversation_selected_file separately from photo consent', () => {
  const photoOnlyGrant: SettingsConsentGrant = {
    version: 1,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity,
    permissions: settingsPermissionsForFeature(
      'conversation',
      'anthropic-api',
      {
        directPhoto: true,
      },
    ),
  };
  const withFileGrant: SettingsConsentGrant = {
    version: 1,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity,
    permissions: settingsPermissionsForFeature(
      'conversation',
      'anthropic-api',
      {
        directPhoto: true,
        selectedFile: 'original',
      },
    ),
  };

  expect(parseSettingsConsentGrant(withFileGrant)).toEqual(withFileGrant);
  expect(withFileGrant.permissions).toContainEqual(
    selectedFilePermissions.original,
  );
  expect(withFileGrant.permissions).toContainEqual(directPhotoPermission);

  const fileRequest = {
    operationRunId: 'run-1',
    providerId: identity.providerId,
    modelId: identity.modelId,
    recipient: identity.recipient,
    remoteProcessing: true,
    consentScope: selectedFileConsentScopes.original,
    allowedScope: { sourceKinds: [] },
    payload: selectedFileScopePayloads.original,
    signal: new AbortController().signal,
  };

  expect(
    settingsGrantCoversRequest(
      photoOnlyGrant,
      identity,
      SETTINGS_CONSENT_CATALOG_VERSION,
      fileRequest,
    ),
  ).toBe(false);
  expect(
    settingsGrantCoversRequest(
      withFileGrant,
      identity,
      SETTINGS_CONSENT_CATALOG_VERSION,
      fileRequest,
    ),
  ).toBe(true);
});

test('alreadyApprovedModelSettings detects selected-file grant and revocation changes', async () => {
  const option = claudeOption();
  const withFileGrant: SettingsConsentGrant = {
    version: 1,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity,
    permissions: settingsPermissionsForFeature(
      'conversation',
      'anthropic-api',
      {
        directPhoto: true,
        selectedFile: 'original',
      },
    ),
  };
  const services = {
    resolveOwner: jest.fn(async () => null),
    resolveTarget: jest.fn(async (_slot, domain) =>
      domain === 'model'
        ? {
            slot: 'conversation' as const,
            domain: 'model' as const,
            identity,
            isCurrent: () => true,
            subscribeInvalidation: () => () => {},
          }
        : null,
    ),
    readGrant: jest.fn(async (_slot, domain) =>
      domain === 'model' ? withFileGrant : null,
    ),
  };

  // Matching grant with selectedFileDisclosed 'original' reuses approval.
  await expect(
    alreadyApprovedModelSettings({
      services,
      slot: 'conversation',
      option,
      photoDisclosed: true,
      selectedFileDisclosed: true,
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).resolves.toBe(true);

  // Explicitly revoking selected-file consent (false) must NOT reuse the grant that still includes it.
  await expect(
    alreadyApprovedModelSettings({
      services,
      slot: 'conversation',
      option,
      photoDisclosed: true,
      selectedFileDisclosed: false,
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).resolves.toBe(false);
});
