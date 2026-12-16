import { Platform } from 'react-native';
import { optionalNativeModule } from '../native/requireNativeModule';
import { optionalConsentFingerprintModule } from '../agent/execution/consentFingerprint';

export interface SavedMemoryShareNative {
  eligible(ids: string[], revision: string): Promise<unknown>;
  capture(id: string, revision: string, attachment: string): Promise<unknown>;
  present(ticket: string, digest: string): Promise<unknown>;
  /** Synchronous revocation is required even while presentation is queued. */
  retire(ticket: string): boolean;
}

/** Absence or a mismatched build leaves the existing Delete lane intact. */
export function savedMemoryShareNative() {
  if (Platform.OS !== 'ios') return;
  const module = optionalNativeModule<SavedMemoryShareNative>(
    'OrotSavedMemoryShare',
  );
  if (
    typeof module?.eligible === 'function' &&
    typeof module.capture === 'function' &&
    typeof module.present === 'function' &&
    typeof module.retire === 'function' &&
    typeof optionalConsentFingerprintModule()?.sha256 === 'function'
  )
    return module;
}
