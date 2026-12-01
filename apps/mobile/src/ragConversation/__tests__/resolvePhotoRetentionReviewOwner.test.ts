import { directPhotoPermission } from '../../agent/execution/directPhotoConsentScope';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { readChatGPTConsentCredential } from '../../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { resolvePhotoRetentionReviewOwner } from '../resolvePhotoRetentionReviewOwner';

jest.mock('../../agent/execution/settingsConsentRecipient', () => ({
  settingsConsentRecipient: () => 'Synthetic recipient',
}));
jest.mock('../../providers/chatGPTConsentIdentity');
jest.mock('../../providers/selection/keychainSelectionStore', () => ({
  providerSelectionStore: { load: jest.fn(), liveWitness: jest.fn() },
}));
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: () => ({
    current: async () => ({ generation: 'a'.repeat(64) }),
    witness: () => () => true,
  }),
}));
jest.mock('../../storage/settingsConsentRepository');

test.each(['current v4', 'legacy', 'wrong account epoch', 'missing'] as const)(
  'local retention review requires the exact current photo send receipt (%s)',
  async mode => {
    const modelId = 'gpt-6.2-sol';
    const providerId = 'chatgpt-plan:synthetic-account:' + modelId;
    const credentialEpoch = 'b'.repeat(64);
    jest
      .mocked(providerSelectionStore.load)
      .mockResolvedValue({ modelId, providerId });
    jest.mocked(providerSelectionStore.liveWitness).mockReturnValue(() => true);
    jest.mocked(readChatGPTConsentCredential).mockResolvedValue({
      epoch: credentialEpoch,
      isCurrent: () => true,
      subscribe: () => () => {},
    });
    const receipt = {
      version: 1 as const,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity: {
        providerId,
        modelId,
        recipient: settingsConsentRecipient(providerId)!,
        authorityGeneration: 'a'.repeat(64),
        credentialEpoch:
          mode === 'wrong account epoch' ? 'c'.repeat(64) : credentialEpoch,
      },
      permissions: [
        {
          ...directPhotoPermission,
          policyVersion:
            mode === 'legacy'
              ? 'selected-inline-photo-group-with-local-reply-v3'
              : directPhotoPermission.policyVersion,
        },
      ],
    };
    const repository = {
      read: jest.fn(async () => (mode === 'missing' ? null : receipt)),
      readReviewGrant: jest.fn(),
      activateJointScopes: jest.fn(),
      activateTogether: jest.fn(),
      activate: jest.fn(),
      stage: jest.fn(),
      cancel: jest.fn(),
      clear: jest.fn(),
    };
    jest.mocked(settingsConsentRepository).mockResolvedValue(repository);
    const controller = new AbortController();
    const owner = await resolvePhotoRetentionReviewOwner(controller.signal);
    if (mode !== 'current v4') expect(owner).toBeNull();
    else {
      expect(owner?.identity).toEqual(receipt.identity);
      expect(owner?.current()).toBe(true);
      controller.abort();
      expect(owner?.current()).toBe(false);
    }
  },
);
