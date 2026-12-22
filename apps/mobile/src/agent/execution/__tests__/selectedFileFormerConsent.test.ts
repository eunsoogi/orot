import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { photoSelection } from '../../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { alreadyApprovedModelSettings } from '../alreadyApprovedModelSettings';
import {
  directPhotoConsentScope,
  directPhotoScopePayload,
} from '../directPhotoConsentScope';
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

test.each(['original', 'extracted_text'] as const)(
  'the former single-transfer consent is asked again for %s and covers nothing',
  async transfer => {
    // This adapter takes documents only on models that also take images.
    const directPhoto = transfer === 'original';
    const { selected } = photoSelection(
      'anthropic-api',
      'offline',
      directPhoto,
    );
    const option = selected.option as ProviderSelectionOption;
    const identity = {
      ...selected.selection,
      recipient: selected.recipient,
      authorityGeneration: 'gen-1',
      credentialEpoch: 'epoch-1',
    };
    const former = {
      ...selectedFilePermissions.original,
      policyVersion: 'selected-inline-document-with-local-question-v1',
    };
    const current = settingsPermissionsForFeature(
      'conversation',
      'anthropic-api',
      { directPhoto, selectedFile: transfer },
    );
    const grantWith = (
      permissions: SettingsConsentGrant['permissions'],
    ): SettingsConsentGrant => ({
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity,
      permissions,
    });
    const isFile = (row: { purpose: string }) => row.purpose === former.purpose;
    const old = grantWith([...current.filter(row => !isFile(row)), former]);
    // The stored grant stays readable, so its other permissions keep working.
    expect(parseSettingsConsentGrant(old)).toEqual(old);
    const covers = (
      grant: SettingsConsentGrant,
      consentScope: OutboundProcessingRequest['consentScope'],
      payload: OutboundProcessingRequest['payload'],
    ) =>
      settingsGrantCoversRequest(
        grant,
        identity,
        SETTINGS_CONSENT_CATALOG_VERSION,
        {
          operationRunId: 'run-1',
          ...identity,
          remoteProcessing: true,
          consentScope,
          allowedScope: { sourceKinds: [] },
          payload,
          signal: new AbortController().signal,
        },
      );
    const file = [
      selectedFileConsentScopes[transfer],
      selectedFileScopePayloads[transfer],
    ] as const;
    const photo = [directPhotoConsentScope, directPhotoScopePayload] as const;
    expect(covers(old, ...file)).toBe(false);
    expect(covers(old, ...photo)).toBe(directPhoto);
    // And a file permission never lends itself to a photo.
    const renewed = grantWith(current);
    expect(covers(renewed, ...file)).toBe(true);
    expect(covers(grantWith(current.filter(isFile)), ...photo)).toBe(false);

    const approved = (grant: SettingsConsentGrant) =>
      alreadyApprovedModelSettings({
        services: {
          resolveOwner: async () => null,
          resolveTarget: async (_slot, domain) =>
            domain === 'model'
              ? {
                  slot: 'conversation',
                  domain,
                  identity,
                  isCurrent: () => true,
                  subscribeInvalidation: () => () => {},
                }
              : null,
          readGrant: async (_slot, domain) =>
            domain === 'model' ? grant : null,
        },
        slot: 'conversation',
        option,
        photoDisclosed: directPhoto,
        selectedFileDisclosed: true,
        signal: new AbortController().signal,
        isCurrent: () => true,
      });
    await expect(approved(old)).resolves.toBe(false);
    await expect(approved(renewed)).resolves.toBe(true);
  },
);
