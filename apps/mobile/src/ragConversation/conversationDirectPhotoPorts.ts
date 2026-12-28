import { createDirectPhotoSettingsAuthorization } from './conversationDirectPhotoAuthorization';
import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';
import { optionalMedicalDocumentImportModule } from '../medicalDocuments/medicalDocumentNativeBridge';
import { captureDirectPhotoGroup } from '@orot/model-runtime';
import { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { settingsConsentCredential } from '../agent/execution/settingsConsentCredential';

/** The dedicated system picker returns only normalized JPEG data for the selected image. */
export const conversationDirectPhotoPorts = {
  hasPicker: () =>
    Boolean(optionalMedicalDocumentImportModule()?.pickConversationImage),
  async pick() {
    const module = optionalMedicalDocumentImportModule();
    if (!module?.pickConversationImage)
      throw new Error('Image picker unavailable.');
    const value = await module.pickConversationImage();
    if (value === null) return null;
    if (typeof value !== 'object' || !value || Array.isArray(value))
      throw new Error('Invalid picker image.');
    const raw = value as Record<string, unknown>;
    const keys = Object.keys(raw);
    const group = captureDirectPhotoGroup(
      keys.length === 1 && keys[0] === 'jpegBase64'
        ? [raw.jpegBase64]
        : keys.length === 1 && keys[0] === 'jpegBase64s'
          ? raw.jpegBase64s
          : undefined,
    );
    if (!group) throw new Error('Invalid picker image.');
    return group.length === 1 ? group[0]! : group;
  },
  grant: createDirectPhotoSettingsAuthorization(),
  async authorization() {
    // Current selection and credentials do not constitute a photo grant.
    // The composer also verifies the separate disclosed scope immediately before dispatch.
    const selection = providerSelectionStore.liveWitness();
    const revision = consentRevision();
    if (!selection || !canReuseConsent()) return null;
    const selected = await resolveSelectedAiProvider({
      // A photo request sizes nothing from the model's window.
      allowPendingContext: true,
    });
    if (!selection() || selected.status !== 'ready') return null;
    // Observe only the recipient selected for this photo.
    const credential = await settingsConsentCredential(selected.provider.id);
    if (!credential || !selection()) return null;
    const current = () =>
      selection() &&
      credential.isCurrent() &&
      canReuseConsent() &&
      consentRevision() === revision;
    if (!current()) return null;
    return {
      selected,
      current,
      subscribe(listener: () => void) {
        const stop = providerSelectionStore.subscribeChanges(listener);
        const release = credential.subscribe(listener);
        return () => {
          stop();
          release();
        };
      },
    };
  },
};
