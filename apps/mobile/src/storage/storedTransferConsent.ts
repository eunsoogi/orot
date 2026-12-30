import { inferenceConsentReceipts } from './inferenceConsentStorage';
import { settingsConsentAuthority } from './settingsConsentAuthority';
import { settingsConsentRepository } from './settingsConsentRepository';
import { settingsConsentSlots } from './settingsConsentStorage';

/**
 * Whether any consent to send data outside the device, to a model or to a search, is
 * stored and was not withdrawn. It is for the settings row only and allows no transfer:
 * every send still checks its own account, model and scope. A consent that cannot be read
 * rejects, so the row never says that nothing is stored when that is unknown.
 */
export async function transferConsentStored(): Promise<boolean> {
  const grants = await settingsConsentRepository();
  for (const slot of settingsConsentSlots) {
    const authority =
      await settingsConsentAuthority(slot).reviewPresentationState();
    if (authority?.kind !== 'active') continue;
    const stored = await grants.readReviewGrant(slot, 'model');
    if (stored.status === 'unreadable')
      throw new Error('Stored consent is unreadable');
    if (
      stored.status === 'present' &&
      stored.grant.identity.authorityGeneration === authority.generation
    )
      return true;
  }
  // The meal photo consents are receipts. Photos that stay on the device have none.
  return inferenceConsentReceipts.any();
}

/** Runs when a stored model consent starts to change. A read started then waits for it. */
export function subscribeTransferConsents(listener: () => void) {
  const stops = settingsConsentSlots.map(slot =>
    settingsConsentAuthority(slot).subscribe(listener),
  );
  return () => {
    for (const stop of stops) stop();
  };
}
