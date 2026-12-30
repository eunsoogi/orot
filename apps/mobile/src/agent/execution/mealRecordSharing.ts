import { mealRecordSharingStore } from '../../storage/mealRecordSharingStorage';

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

/** The switch as it is now; a failed read rejects and settles nothing. */
export async function isMealRecordSharingOn(): Promise<boolean> {
  const captured = revision;
  const stored = await mealRecordSharingStore.read();
  if (typeof stored === 'string') return stored === 'on';
  // Only a carried value needs the saved model and account, so most starts never load them.
  const { carriedConsentCounts } =
    require('./carriedConsentCounts') as typeof import('./carriedConsentCounts');
  const counts = await carriedConsentCounts(stored.carriedFrom);
  if (counts === undefined) throw new Error('Meal record sharing is unknown');
  // The same value, now without the consent it came from.
  await mealRecordSharingStore.write(counts, () => revision === captured);
  return counts;
}

/** A witness that ends with the next change, or null while nothing may go along. */
export async function mealRecordSharingWitness(): Promise<
  (() => boolean) | null
> {
  const captured = revision;
  const on = await isMealRecordSharingOn().catch(() => false);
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
 * Before a Conversation model, its consent or the overseas choice is saved. A carried value
 * can only be told from what was saved until then, so it is settled first: a switch that
 * was on stays on, also when the save changes the model, and one whose consent no longer
 * counted is not turned on by the save. When that cannot be told now, the save fails.
 */
export const settleMealRecordSharing = async () => {
  await isMealRecordSharingOn();
};
