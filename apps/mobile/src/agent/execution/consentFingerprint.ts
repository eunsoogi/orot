import { optionalNativeModule } from '../../native/requireNativeModule';

interface ConsentFingerprintModule {
  sha256(text: string): Promise<string>;
}

export function optionalConsentFingerprintModule() {
  return optionalNativeModule<ConsentFingerprintModule>(
    'OrotConsentFingerprint',
  );
}

/** CryptoKit hashes an ephemeral snapshot; neither native logging nor storage receives its plaintext. */
export async function fingerprintConsentSnapshot(
  snapshot: string,
): Promise<string> {
  const bridge = optionalConsentFingerprintModule();
  if (!bridge) throw new Error('Consent fingerprinting is unavailable.');
  return bridge.sha256(snapshot);
}
