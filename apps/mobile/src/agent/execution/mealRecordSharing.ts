import { mealRecordSharingStore } from '../../storage/mealRecordSharingStorage';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { settingsConsentCredential } from './settingsConsentCredential';

/**
 * The meal record switch of the diet settings. It only says whether meal records may go
 * along: it stores no consent, and a consent that names them never turns it on. Meal
 * records leave the device only while it is on and a counting consent names them.
 */
let revision = 0;
const listeners = new Set<() => void>();
/** Runs as soon as a change starts, so work that carries meal records stops at once. */
export function subscribeMealRecordSharing(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the consent the earlier switch wrote still belongs to the saved account and
 * was not replaced or withdrawn; undefined when that cannot be told now. */
async function carriedStillCounts(
  generation: string,
): Promise<boolean | undefined> {
  const authority =
    await settingsConsentAuthority('conversation').reviewPresentationState();
  if (!authority?.current()) return undefined;
  if (authority.kind !== 'active' || authority.generation !== generation)
    return false;
  const grant = await (
    await settingsConsentRepository()
  ).read('conversation', 'model');
  if (grant?.identity.authorityGeneration !== generation) return false;
  const credential = await settingsConsentCredential(
    grant.identity.providerId,
    false,
  );
  if (!authority.current()) return undefined;
  return credential
    ? credential.epoch === grant.identity.credentialEpoch
    : undefined;
}

async function resolve(unknownIsOff = false): Promise<boolean> {
  const captured = revision;
  const stored = await mealRecordSharingStore.read();
  if (typeof stored === 'string') return stored === 'on';
  const counts = await carriedStillCounts(stored.carriedFrom);
  if (counts === undefined && !unknownIsOff)
    throw new Error('Meal record sharing is unknown');
  // The same value, now without the consent it came from.
  await mealRecordSharingStore.write(
    counts === true,
    () => revision === captured,
  );
  return counts === true;
}

/** The switch as it is now; a failed read rejects. */
export const isMealRecordSharingOn = () => resolve();

/** A witness that ends with the next change, or null while nothing may go along. */
export async function mealRecordSharingWitness(): Promise<
  (() => boolean) | null
> {
  const captured = revision;
  const on = await resolve().catch(() => false);
  return on && revision === captured ? () => revision === captured : null;
}

/** Meal records also need the switch, whatever the consent names. */
export const mealRecordsMayGo = (
  scope: { readonly dataCategories: readonly string[] } | undefined,
  witness = mealRecordSharingWitness,
) =>
  scope?.dataCategories.includes('meal_records')
    ? witness()
    : Promise.resolve(() => true);

/** The person's choice, or `false` for a withdrawn consent. */
export async function writeMealRecordSharing(
  on: boolean,
  stillValid?: () => boolean,
) {
  revision += 1;
  for (const listener of [...listeners]) listener();
  await mealRecordSharingStore.write(on, stillValid);
}

/**
 * Before a Conversation consent is stored or replaced. A carried value can only be told
 * from the consent it came from, so it is settled first: a switch that was on stays on,
 * and one whose consent no longer counted, or cannot be told to, is not turned on by the
 * new consent. A failed read fails the save.
 */
export const settleMealRecordSharing = async () => {
  await resolve(true);
};
