import {
  CALENDAR_DECISIONS_PROVIDER_ID,
  calendarDecisionsCatalogIds,
  isCalendarDecisionsProvider,
  isCalendarDecisionsSelection,
} from '../calendarDecisionsIdentity';
import {
  calendarApiProvider,
  calendarCatalogIds,
} from '../../../calendarModelSettings/calendarCatalogCache';

// Saved choices, consent records and the catalog cache already hold these
// values. Moving the adapter must not change any stored identity.
test('keeps the stored Decisions provider and model identity', () => {
  expect(CALENDAR_DECISIONS_PROVIDER_ID).toBe('openai-api-decisions');
  expect(calendarApiProvider).toBe(CALENDAR_DECISIONS_PROVIDER_ID);
  expect(isCalendarDecisionsProvider('openai-api-decisions')).toBe(true);
  expect(isCalendarDecisionsProvider('openai-api')).toBe(false);
  expect(isCalendarDecisionsProvider(undefined)).toBe(false);
  expect(
    isCalendarDecisionsSelection({
      providerId: 'openai-api-decisions',
      modelId: 'gpt-6-luna',
    }),
  ).toBe(true);
  for (const selection of [
    { providerId: 'openai-api-decisions', modelId: 'gpt-6-sol' },
    { providerId: 'openai-api', modelId: 'gpt-6-luna' },
    null,
  ])
    expect(isCalendarDecisionsSelection(selection)).toBe(false);
});

test('keeps only the documented Decisions model from a catalog', () => {
  const ids = ['gpt-live-1.1', 'gpt-6-sol', 'gpt-6-luna', 7];
  expect(calendarDecisionsCatalogIds(ids)).toEqual(['gpt-6-luna']);
  expect(calendarCatalogIds(ids)).toEqual(['gpt-6-luna']);
  expect(calendarDecisionsCatalogIds(['gpt-6-sol'])).toEqual([]);
});
