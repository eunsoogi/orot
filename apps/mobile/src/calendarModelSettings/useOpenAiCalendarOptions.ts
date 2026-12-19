import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { ModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection/types';
import { voiceSettingsStore } from '../voiceSettings/voiceSettingsStore';
import { calendarApiProvider } from './calendarCatalogCache';
import { readCalendarCatalogDisplay } from './readCalendarCatalogDisplay';

type Controls = readonly [
  MutableRefObject<AbortController | null>,
  MutableRefObject<number | null>,
  (value: boolean) => void,
  Dispatch<SetStateAction<ProviderSelectionOption | null>>,
];

/** Separates live chooser eligibility from the saved label. A captured picker
 * callback must not restore a withdrawn row even before React renders. */
export function useOpenAiCalendarOptions(
  services: ModelSettingsServices,
  [controller, accountRevision, setRefreshing, setPending]: Controls,
  saved: ProviderSelection | null,
) {
  const { voice } = services;
  const [apiOptions, setOptions] = useState<ProviderSelectionOption[]>([]);
  const [display, setDisplay] = useState<ProviderSelectionOption[]>([]);
  const latest = useRef(apiOptions);
  const displayRows = useRef(display);
  const withdrawn = useRef(new WeakSet<ProviderSelectionOption>());
  const displayRead = useRef(0);
  const setApiOptions = useCallback((options: ProviderSelectionOption[]) => {
    latest.current = options;
    setOptions(options);
  }, []);
  const setDisplayedApiOptions = useCallback(
    (options: ProviderSelectionOption[]) => {
      displayRows.current = options;
      setDisplay(options);
    },
    [],
  );
  const loadDisplayed = useCallback(
    async (revision: number, signal: AbortSignal, current: () => boolean) => {
      const captured = displayRead.current;
      const options = await readCalendarCatalogDisplay(
        services,
        revision,
        signal,
        current,
      );
      if (!current()) return;
      if (captured !== displayRead.current) {
        // A retired read may still name the exact saved selection, not a row.
        for (const row of options) withdrawn.current.add(row);
      }
      setDisplayedApiOptions(options);
    },
    [services, setDisplayedApiOptions],
  );
  useEffect(() => {
    if (voice !== voiceSettingsStore) return;
    return voiceSettingsStore.subscribeOpenAiCatalogSettlement?.(settlement => {
      displayRead.current += 1;
      if (settlement.denied) {
        controller.current?.abort();
        accountRevision.current = null;
        setRefreshing(false);
      }
      for (const row of displayRows.current) {
        if (!settlement.retains(row.modelId)) withdrawn.current.add(row);
      }
      setPending(choice =>
        choice?.provider.id === calendarApiProvider &&
        !settlement.retains(choice.modelId)
          ? null
          : choice,
      );
      // Only this route's own explicit refresh may add a selectable row.
      setApiOptions(
        latest.current.filter(option => settlement.retains(option.modelId)),
      );
    });
  }, [
    voice,
    controller,
    accountRevision,
    setApiOptions,
    setPending,
    setRefreshing,
  ]);
  return {
    apiOptions,
    setApiOptions,
    setDisplayedApiOptions,
    loadDisplayed,
    displayedApiOptions: display.filter(
      option =>
        !withdrawn.current.has(option) ||
        (option.provider.id === saved?.providerId &&
          option.modelId === saved.modelId),
    ),
    allowsOpenAiChoice: (option: ProviderSelectionOption) =>
      voice !== voiceSettingsStore ||
      option.provider.id !== calendarApiProvider ||
      latest.current.includes(option),
  };
}
