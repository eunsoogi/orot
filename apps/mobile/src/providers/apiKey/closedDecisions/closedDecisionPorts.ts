import type { LanguageModelRequest } from '@orot/model-runtime';
import type { ProviderSelection } from '../../selection/types';
import { calendarCandidatesFromRequest } from '../../calendarDecisions/calendarDecisionsRequest';
import { isCatalogDecisionsModel } from './identity';
import { sendGeminiDecisions } from './transport';
import {
  prepareGeminiCalendarDecisions,
  prepareGeminiMealPhotoDecisions,
} from './wire';

type OwnedInvocation = {
  readonly selected: ProviderSelection;
  readonly approvedCredentialEpoch: string;
  readonly signal: AbortSignal;
  current(): boolean;
  beforeNativeStart(): boolean;
};

function selected(input: OwnedInvocation) {
  const { providerId, modelId } = input.selected;
  if (
    isCatalogDecisionsModel(providerId, modelId) &&
    !input.signal.aborted &&
    input.current()
  )
    return modelId;
}

export async function classifyGeminiCalendar(
  request: LanguageModelRequest,
  owner: OwnedInvocation,
) {
  const model = selected(owner);
  if (!model) return;
  try {
    // The same Calendar task, result schema and literal citation cardinality as before.
    const safe = calendarCandidatesFromRequest(request);
    const wire = prepareGeminiCalendarDecisions(safe, model);
    if (!wire) return;
    return await sendGeminiDecisions({
      purpose: 'calendar',
      approvedCredentialEpoch: owner.approvedCredentialEpoch,
      body: wire.body,
      parse: wire.parse,
      signal: owner.signal,
      current: () => selected(owner) === model,
      beforeNativeStart: () => owner.beforeNativeStart(),
    });
  } catch {
    return undefined;
  }
}

export async function classifyGeminiMealPhotos(
  jpegBase64s: readonly string[],
  owner: OwnedInvocation,
) {
  const model = selected(owner);
  if (!model) return;
  const wire = prepareGeminiMealPhotoDecisions(jpegBase64s, model);
  if (!wire) return;
  return sendGeminiDecisions({
    purpose: 'meal-photo',
    approvedCredentialEpoch: owner.approvedCredentialEpoch,
    body: wire.body,
    parse: wire.parse,
    signal: owner.signal,
    current: () => selected(owner) === model,
    beforeNativeStart: () => owner.beforeNativeStart(),
  });
}
