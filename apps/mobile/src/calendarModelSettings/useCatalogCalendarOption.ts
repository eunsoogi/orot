import {
  findSelectedOption,
  resolveProviderSelection,
} from '../providers/selection/providerSelection';
import { calendarModelRequirements as requirements } from './CalendarApiCatalogChoices';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  catalogCalendarOptionCurrent,
  loadCatalogCalendarOptions,
  subscribeCatalogCalendar,
} from '../providers/apiKey/closedDecisions/calendarOption';
import { savedApiKeySelectionOption } from '../providers/apiKey/apiKeySelectionOptions';
import type { ApiKeyCatalogControls } from '../providers/apiKey/useApiKeySelectionOptions';
import { isCatalogDecisionsModel } from '../providers/apiKey/closedDecisions/identity';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection/types';

export function calendarChoiceIsCurrent(
  pending: ProviderSelectionOption,
  current: ProviderSelectionOption | undefined,
) {
  return (
    !isCatalogDecisionsModel(pending.provider.id, pending.modelId) ||
    (pending === current && catalogCalendarOptionCurrent(pending))
  );
}

export function useCalendarSelectableOptions(
  standard: readonly ProviderSelectionOption[],
  openAi: readonly ProviderSelectionOption[],
  setPending: Dispatch<SetStateAction<ProviderSelectionOption | null>>,
) {
  const [catalog, setCatalog] = useState<readonly ProviderSelectionOption[]>(
    [],
  );
  useEffect(() => {
    let sequence = 0;
    let active = true;
    const load = () => {
      const request = ++sequence;
      setCatalog([]);
      loadCatalogCalendarOptions().then(
        values => {
          if (active && request === sequence)
            setCatalog(values.filter(catalogCalendarOptionCurrent));
        },
        () => {},
      );
    };
    const unsubscribe = subscribeCatalogCalendar(() => {
      setPending(value =>
        value && !calendarChoiceIsCurrent(value, value) ? null : value,
      );
      load();
    });
    load();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [setPending]);
  return [
    ...standard.filter(
      item => !isCatalogDecisionsModel(item.provider.id, item.modelId),
    ),
    ...openAi,
    ...catalog.filter(catalogCalendarOptionCurrent),
  ];
}

/** Generic display metadata must never relabel a saved Decisions model. */
export function readOnlyCalendarOption(
  saved: ProviderSelection | null,
  live: ProviderSelectionOption | undefined,
  catalog: ApiKeyCatalogControls | undefined,
) {
  if (
    live ||
    (saved && isCatalogDecisionsModel(saved.providerId, saved.modelId))
  )
    return;
  return savedApiKeySelectionOption(saved, catalog?.states);
}

export function calendarPendingChoice(
  options: readonly ProviderSelectionOption[],
  pending: ProviderSelectionOption | null,
) {
  if (!pending) return { current: undefined, resolution: null };
  const selection = {
    providerId: pending.provider.id,
    modelId: pending.modelId,
  };
  const current = findSelectedOption(options, selection);
  return {
    current,
    resolution: calendarChoiceIsCurrent(pending, current)
      ? resolveProviderSelection(selection, options, requirements)
      : null,
  };
}
