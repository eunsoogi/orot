import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { subscribeChatGPTAccountChanges } from '../../providers/selection/chatGPTServices';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';

/** Drop visible read-only state on owner changes without reading keys or granting execution. */
export function subscribeHealthPatternPresentationLoss(retire: () => void) {
  const release = [
    subscribeLocalDataClear(retire),
    providerSelectionStore.subscribeChanges(retire),
    subscribeChatGPTAccountChanges(retire),
    chatGPTCredentialMutation.subscribe(retire),
    apiCredentialMutation.subscribe(retire),
    settingsConsentAuthority('conversation').subscribe(retire),
    ...apiKeyProviders.map(descriptor =>
      apiKeyCredentialStore(descriptor).subscribe(retire),
    ),
  ];
  return () => release.forEach(stop => stop());
}
