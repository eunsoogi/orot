import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { setupPhotoSend } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { analysisPhotoUses } from '../analysisPhotoScope';
import { directPhotoPermission } from '../directPhotoConsentScope';
import {
  isCatalogDomainPermission,
  settingsPermissionsForFeature,
  SETTINGS_CONSENT_CATALOG_VERSION as catalogVersion,
} from '../settingsConsentCatalog';
import {
  settingsGrantCoversRequest,
  type SettingsConsentGrant,
} from '../settingsConsentGrant';
import { alreadyApprovedModelSettings } from '../alreadyApprovedModelSettings';

const {
  input: { selected, signal },
} = setupPhotoSend({ modelId: 'gpt-6.2-sol' });
const { recipient, selection, option } = selected;
const identity = {
  ...selection,
  recipient,
  credentialEpoch: 'one',
  authorityGeneration: 'settings',
};
const { providerId } = identity;
const previous: SettingsConsentGrant = {
  version: 1,
  catalogVersion,
  identity,
  permissions: settingsPermissionsForFeature('conversation', providerId, {
    directPhoto: true,
    mealRecords: true,
  }),
};

test('an unchanged legacy Settings owner can reopen without granting image analysis or requesting renewal', async () => {
  const readGrant = jest.fn(async (_slot: unknown, domain: string) =>
    domain === 'model' ? previous : null,
  );
  const isCurrent = () => true;
  const result = await alreadyApprovedModelSettings({
    slot: 'conversation',
    option,
    photoDisclosed: true,
    mealRecords: true,
    isCurrent,
    signal,
    services: {
      resolveOwner: jest.fn(),
      readGrant,
      resolveTarget: async (slot, domain) =>
        domain === 'model' ? { slot, domain, identity, isCurrent } : null,
    },
  });
  expect(result).toBe(true);
  expect(previous.permissions).toContainEqual(directPhotoPermission);
  expect(
    previous.permissions.some(p => p.dataCategories.includes('photo_ocr')),
  ).toBe(true);
  expect(
    previous.permissions.some(p =>
      p.dataCategories.includes('sent_conversation_image'),
    ),
  ).toBe(false);
});

test.each(Object.values(analysisPhotoUses))(
  'each analysis image permission binds just its own use and no text, id or other domain',
  use => {
    const request: OutboundProcessingRequest = {
      ...selection,
      recipient,
      signal,
      operationRunId: 'synthetic',
      remoteProcessing: true,
      consentScope: use.scope,
      payload: use.payload,
      allowedScope: { sourceKinds: [] },
    };
    const grant: SettingsConsentGrant = {
      ...previous,
      permissions: [...previous.permissions, use.permission],
    };
    const covers = (patch: Partial<OutboundProcessingRequest>) =>
      settingsGrantCoversRequest(grant, identity, catalogVersion, {
        ...request,
        ...patch,
      });
    expect(covers({})).toBe(true);
    expect(
      settingsGrantCoversRequest(previous, identity, catalogVersion, request),
    ).toBe(false);
    expect(covers({ payload: { ...use.payload } })).toBe(false);
    expect(covers({ recipient: 'different recipient' })).toBe(false);
    expect(covers({ providerId: 'different account' })).toBe(false);
    expect(covers({ modelId: 'different model' })).toBe(false);
    expect(covers({ remoteProcessing: false })).toBe(false);
    expect(
      covers({ allowedScope: { sourceKinds: [], sourceIds: ['unexpected'] } }),
    ).toBe(false);
    expect(
      covers({ consentScope: { ...use.scope, dataCategories: ['photo_ocr'] } }),
    ).toBe(false);
    for (const peer of Object.values(analysisPhotoUses)) {
      if (peer === use) continue;
      expect(covers({ payload: peer.payload })).toBe(false);
      expect(covers({ consentScope: peer.scope, payload: peer.payload })).toBe(
        false,
      );
    }
    expect(
      isCatalogDomainPermission(
        'conversation',
        'model',
        use.permission,
        providerId,
      ),
    ).toBe(true);
    for (const domain of ['public-web', 'medical-search'] as const)
      expect(
        isCatalogDomainPermission(
          'conversation',
          domain,
          use.permission,
          providerId,
        ),
      ).toBe(false);
    for (const slot of ['calendar', 'voice', 'voice-responses'] as const)
      expect(
        isCatalogDomainPermission(slot, 'model', use.permission, providerId),
      ).toBe(false);
  },
);
