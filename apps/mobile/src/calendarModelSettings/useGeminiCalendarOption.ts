import {
  findSelectedOption,
  resolveProviderSelection,
} from '../providers/selection/providerSelection';
import { calendarModelRequirements as requirements } from './CalendarApiCatalogChoices';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  geminiCalendarOptionCurrent,
  loadGeminiCalendarOption,
  subscribeGeminiCalendar,
} from '../providers/geminiDecisions/geminiCalendarOption';
import { savedApiKeySelectionOption } from '../providers/apiKey/apiKeySelectionOptions';
import type { ApiKeyCatalogControls } from '../providers/apiKey/useApiKeySelectionOptions';
import { isGeminiDecisionsModel } from '../providers/geminiDecisions/geminiDecisionsIdentity';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection/types';

export function calendarChoiceIsCurrent(
  pending: ProviderSelectionOption,
  current: ProviderSelectionOption | undefined,
) {
  return (
    !isGeminiDecisionsModel(pending.provider.id, pending.modelId) ||
    (pending === current && geminiCalendarOptionCurrent(pending))
  );
}

export function useCalendarSelectableOptions(
  standard: readonly ProviderSelectionOption[],
  openAi: readonly ProviderSelectionOption[],
  setPending: Dispatch<SetStateAction<ProviderSelectionOption | null>>,
) {
  const [option, setOption] = useState<ProviderSelectionOption>();
  useEffect(() => {
    let sequence = 0;
    let active = true;
    const load = () => {
      const request = ++sequence;
      setOption(undefined);
      void loadGeminiCalendarOption().then(
        value => {
          if (
            active &&
            request === sequence &&
            value &&
            geminiCalendarOptionCurrent(value)
          )
            setOption(value);
        },
        () => {},
      );
    };
    const unsubscribe = subscribeGeminiCalendar(() => {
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
      item => !isGeminiDecisionsModel(item.provider.id, item.modelId),
    ),
    ...openAi,
    ...(option && geminiCalendarOptionCurrent(option) ? [option] : []),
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
    (saved && isGeminiDecisionsModel(saved.providerId, saved.modelId))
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
