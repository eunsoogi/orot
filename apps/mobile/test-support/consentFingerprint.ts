import { installNativeModule } from './installNativeModule';

/** Preserve the production digest shape without requiring an iOS bridge.
 * The caller restores its own descriptor after the last protected read. */
export function installConsentFingerprint() {
  return installNativeModule('OrotConsentFingerprint', {
    sha256: async (value: string) =>
      require('node:crypto').createHash('sha256').update(value).digest('hex'),
  });
}
