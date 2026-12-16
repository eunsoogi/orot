import type { LanguageModelRequest } from '@orot/model-runtime';
import type { ProviderSelection } from '../selection/types';
import { calendarCandidatesFromRequest } from '../calendarDecisions/calendarDecisionsRequest';
import {
  geminiDecisionsModel,
  geminiDecisionsProvider,
} from './geminiDecisionsIdentity';
import { sendGeminiDecisions } from './geminiDecisionsTransport';
import {
  prepareGeminiCalendarDecisions,
  prepareGeminiMealPhotoDecisions,
} from './geminiDecisionsWire';

type OwnedInvocation = {
  readonly selected: ProviderSelection;
  readonly approvedCredentialEpoch: string;
  readonly signal: AbortSignal;
  current(): boolean;
  beforeNativeStart(): boolean;
};

function selected(input: OwnedInvocation): boolean {
  return (
    input.selected.providerId === geminiDecisionsProvider &&
    input.selected.modelId === geminiDecisionsModel &&
    !input.signal.aborted &&
    input.current()
  );
}

export async function classifyGeminiCalendar(
  request: LanguageModelRequest,
  owner: OwnedInvocation,
) {
  if (!selected(owner)) return;
  try {
    // The same Calendar task, result schema and literal citation cardinality as before.
    const safe = calendarCandidatesFromRequest(request);
    const wire = prepareGeminiCalendarDecisions(safe);
    if (!wire) return;
    return await sendGeminiDecisions({
      purpose: 'calendar',
      approvedCredentialEpoch: owner.approvedCredentialEpoch,
      body: wire.body,
      parse: wire.parse,
      signal: owner.signal,
      current: () => selected(owner),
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
  if (!selected(owner)) return;
  const wire = prepareGeminiMealPhotoDecisions(jpegBase64s);
  if (!wire) return;
  return sendGeminiDecisions({
    purpose: 'meal-photo',
    approvedCredentialEpoch: owner.approvedCredentialEpoch,
    body: wire.body,
    parse: wire.parse,
    signal: owner.signal,
    current: () => selected(owner),
    beforeNativeStart: () => owner.beforeNativeStart(),
  });
}
