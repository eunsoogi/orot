import { directPhotoPermission } from '../../agent/execution/directPhotoConsentScope';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import {
  resolveSettingsConsentOwner,
  resolveSettingsConsentTarget,
} from '../../agent/execution/settingsConsentOwner';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import type { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { mutateChatGPTConsentCredential } from '../../providers/chatGPTConsentIdentity';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { createDirectPhotoSettingsAuthorization } from '../conversationDirectPhotoAuthorization';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';

/** The app's own photo authorization and grant: the saved selection, the
 * account identity and the consent authority notify the Send themselves. Only
 * the Keychain, the model and the photo transport are synthetic. The test file
 * mocks `react-native-keychain` and `aiFeatures/integration/provider`. */
export async function appPhotoAuthority(
  selected: ReturnType<typeof setupPhotoSend>['input']['selected'],
) {
  const choice = {
    providerId: selected.provider.id,
    modelId: selected.modelId,
  };
  const authority = settingsConsentAuthority('conversation');
  jest.mocked(resolveSelectedAiProvider).mockResolvedValue(selected);
  await mutateChatGPTConsentCredential(async () => {}, false);
  await authority.complete(await authority.suspend(), async () => true);
  await providerSelectionStore.save(choice);
  const app = jest.requireActual<
    typeof import('../conversationDirectPhotoPorts')
  >('../conversationDirectPhotoPorts').conversationDirectPhotoPorts;
  jest
    .mocked(ports.authorization)
    .mockImplementation(() => app.authorization());
  let identity: NonNullable<
    Awaited<ReturnType<typeof resolveSettingsConsentOwner>>
  >['identity'];
  const grant = createDirectPhotoSettingsAuthorization({
    resolveTarget: resolveSettingsConsentTarget,
    async resolveOwner(request) {
      const owner = await resolveSettingsConsentOwner(request);
      if (owner) identity = owner.identity;
      return owner;
    },
    readGrant: async () => ({
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity,
      permissions: [directPhotoPermission],
    }),
  });
  jest.mocked(ports.grant).mockImplementation(grant);
  return {
    choice,
    /** What the settings do: save a model, sign out, withdraw the consent. */
    save: (value: typeof choice) => providerSelectionStore.save(value),
    signOut: () => mutateChatGPTConsentCredential(async () => {}, true),
    withdrawConsent: () => authority.suspend(),
  };
}
