import { noSavedAccount } from '../../providers/noSavedAccount';
import { settingsConsentCredential } from './settingsConsentCredential';

/**
 * The account a consent for this provider would belong to now: `null` when none is saved,
 * `undefined` when that cannot be read now. `settingsConsentCredential` answers `null` to
 * both, which is enough to refuse a transfer but not to say why.
 */
export async function savedAccountEpoch(
  providerId: string,
): Promise<string | null | undefined> {
  const credential = await settingsConsentCredential(providerId);
  if (credential) return credential.epoch;
  return (await noSavedAccount(providerId)) ? null : undefined;
}
