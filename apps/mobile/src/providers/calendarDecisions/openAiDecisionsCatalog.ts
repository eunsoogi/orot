import { calendarDecisionsModel } from '@orot/provider-openai';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import type { ModelCatalogPurpose } from '../modelCatalogLifecycle';
import { openAiCatalogModelAllowed } from '../openAiResponses/openAiResponsesCatalogPolicy';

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
export async function readOpenAiDecisionsWitness(
  revision: number,
  purpose: ModelCatalogPurpose = 'saved',
) {
  const credential = apiCredentialMutation.capture();
  if (!credential) return;
  const catalog = await voiceSettingsStore
    .loadMenuResponsesCatalogProof(revision)
    .catch(() => undefined);
  if (!catalog?.ids.includes(calendarDecisionsModel)) return;
  const current = () =>
    credential() &&
    catalog.isCurrent(calendarDecisionsModel) &&
    openAiCatalogModelAllowed(
      calendarDecisionsModel,
      purpose,
      catalog.shutdownDate?.(calendarDecisionsModel),
    );
  if (!current()) return;
  revisions.set(current, revision);
  return current;
}

/** Return only the display identity and its exact revision witness.
 * The feature should not need a vendor model ID, an account key, or a new grant. */
export async function readOpenAiDecisionsDisplayChoice(revision: number) {
  const isCurrent = await readOpenAiDecisionsWitness(revision, 'adoption');
  if (!isCurrent) return;
  return { modelId: calendarDecisionsModel, isCurrent } as const;
}
