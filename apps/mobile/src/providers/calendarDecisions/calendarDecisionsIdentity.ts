import { calendarDecisionsModel } from '@orot/provider-openai';

/** Stored identity of the Calendar Decisions service. Saved choices, consent
 * records and the catalog cache keep this exact value. */
export const CALENDAR_DECISIONS_PROVIDER_ID = 'openai-api-decisions';

export function isCalendarDecisionsProvider(providerId: string | undefined) {
  return providerId === CALENDAR_DECISIONS_PROVIDER_ID;
}

/** Only the one documented Decisions model of this service is selectable. */
export function isCalendarDecisionsSelection(
  selection: { readonly providerId: string; readonly modelId: string } | null,
) {
  return (
    isCalendarDecisionsProvider(selection?.providerId) &&
    selection?.modelId === calendarDecisionsModel
  );
}

/** Keep only the documented Decisions model from a catalog answer. */
export function calendarDecisionsCatalogIds(ids: readonly unknown[]) {
  return ids.includes(calendarDecisionsModel) ? [calendarDecisionsModel] : [];
}
