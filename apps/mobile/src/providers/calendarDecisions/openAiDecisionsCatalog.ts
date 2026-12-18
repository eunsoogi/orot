import { calendarDecisionsModel } from '@orot/provider-openai';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';

const revisions = new WeakMap<() => boolean, number>();

/** A fabricated callback cannot stand in for an observed account snapshot. */
export function openAiDecisionsWitnessIsCurrent(
  witness: (() => boolean) | undefined,
  revision: number,
) {
  return Boolean(witness && revisions.get(witness) === revision && witness());
}

/** OpenAI documents this exact model on the dedicated Decisions endpoint.
 * The existing all-IDs account snapshot proves current availability, not
 * a new transport permission or generic Responses capability. */
export async function readOpenAiDecisionsWitness(revision: number) {
  const credential = apiCredentialMutation.capture();
  if (!credential) return;
  const catalog = await voiceSettingsStore
    .loadMenuResponsesCatalogProof(revision)
    .catch(() => undefined);
  if (!catalog?.ids.includes(calendarDecisionsModel)) return;
  const current = () =>
    credential() && catalog.isCurrent(calendarDecisionsModel);
  if (!current()) return;
  revisions.set(current, revision);
  return current;
}
