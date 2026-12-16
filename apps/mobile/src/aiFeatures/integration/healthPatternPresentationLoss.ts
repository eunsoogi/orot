import { subscribeSelectionOwnerChanges } from '../../providers/selection/subscribeSelectionOwnerChanges';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';

/** Drop visible read-only state on owner changes without reading keys or granting execution. */
export function subscribeHealthPatternPresentationLoss(retire: () => void) {
  return subscribeSelectionOwnerChanges(
    retire,
    subscribeLocalDataClear,
    subscribeLocalSourceDeletion,
    apiCredentialMutation.subscribe,
    settingsConsentAuthority('conversation').subscribe,
  );
}
