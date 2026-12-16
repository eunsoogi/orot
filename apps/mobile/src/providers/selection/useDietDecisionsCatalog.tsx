import { FeatureCatalogRefreshButton } from './SettingsFeatureCatalogAction';
import { calendarDecisionsProviderLabel } from '../../calendarModelSettings/calendarDecisionsPresentation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { voiceSettingsStore as voice } from '../../voiceSettings/voiceSettingsStore';
import { calendarDecisionsCatalogIds } from '../calendarDecisions/calendarDecisionsIdentity';
import { createMealPhotoDecisionsOption } from '../calendarDecisions/mealPhotoDecisionsAdapter';
import {
  loadCatalogDietDecisionsOption,
  subscribeCatalogDietDecisions,
} from '../apiKey/closedDecisions/dietPhotoAdapter';
import type { ProviderSelectionOption } from './types';

/** Fresh metadata belongs to one account generation. No network call happens
 * until the user asks to refresh, and this catalog carries no photo grant. */
function useDietDecisionsCatalog(enabled: boolean) {
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [options, setOptions] = useState<ProviderSelectionOption[]>([]);
  const [message, setMessage] = useState('');
  const owner = useRef<AbortController | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let generation = 0;
    const controller = new AbortController();
    owner.current = controller;
    function update() {
      const captured = ++generation;
      request.current?.abort();
      request.current = undefined;
      setConnected(false);
      setOptions([]);
      setRefreshing(false);
      setMessage('');
      voice.accountStatus().then(
        value => {
          if (!controller.signal.aborted && generation === captured)
            setConnected(value.connected);
        },
        () => undefined,
      );
    }
    const stop = voice.subscribe(update);
    update();
    return () => {
      controller.abort();
      request.current?.abort();
      stop();
      owner.current = undefined;
      request.current = undefined;
    };
  }, [enabled]);
  const refresh = useCallback(async () => {
    const live = owner.current;
    if (!connected || !live || live.signal.aborted || request.current) return;
    const run = new AbortController();
    request.current = run;
    const owns = () => !live.signal.aborted && request.current === run;
    const current = () => owns() && !run.signal.aborted;
    const timeout = setTimeout(() => run.abort(), 15_000);
    setRefreshing(true);
    setOptions([]);
    setMessage('');
    try {
      const account = await voice.accountStatus();
      if (!current() || !account.connected) return;
      const result = await voice.discoverModels(run.signal);
      if (
        !current() ||
        result.revision !== account.revision ||
        !voice.accountRevisionMatches(account.revision)
      )
        return;
      const fresh = calendarDecisionsCatalogIds(result.ids).flatMap(id => {
        const option = createMealPhotoDecisionsOption(id, result.revision);
        return option ? [option] : [];
      });
      setOptions(fresh);
      setMessage(fresh.length ? '' : t('modelSettings.noDecisionModels'));
    } catch {
      if (owns()) setMessage(t('modelSettings.modelLoadFailed'));
    } finally {
      clearTimeout(timeout);
      if (owns()) {
        request.current = undefined;
        setRefreshing(false);
      }
    }
  }, [connected]);
  return {
    connected: enabled && connected,
    refreshing,
    options,
    refresh,
    message,
  };
}

function useCatalogDietDecisions(enabled: boolean) {
  const [option, setOption] = useState<ProviderSelectionOption>();
  useEffect(() => {
    if (!enabled) return;
    let retired = false;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      setOption(undefined);
      loadCatalogDietDecisionsOption().then(
        next => {
          if (!retired && generation === current) setOption(next);
        },
        () => undefined,
      );
    };
    const stop = subscribeCatalogDietDecisions(refresh);
    refresh();
    return () => {
      retired = true;
      stop();
    };
  }, [enabled]);
  return enabled ? option : undefined;
}

/** Compose with the shared selector; no control or route is added to Menu. */
export function useDietDecisionsPicker(
  enabled: boolean,
  base: readonly ProviderSelectionOption[],
) {
  const decisions = useDietDecisionsCatalog(enabled);
  const closedCatalogOption = useCatalogDietDecisions(enabled);
  return {
    options: enabled
      ? [
          ...base,
          ...decisions.options,
          ...(closedCatalogOption ? [closedCatalogOption] : []),
        ]
      : base,
    pickerProps: {
      extraFamily: decisions.connected
        ? { id: 'calendar-decisions', label: calendarDecisionsProviderLabel }
        : undefined,
      extraCatalogAction: decisions.connected ? (
        <FeatureCatalogRefreshButton
          provider={calendarDecisionsProviderLabel}
          busy={decisions.refreshing}
          onRefresh={() => {
            decisions.refresh().catch(() => undefined);
          }}
          testID="diet-decisions-refresh"
        />
      ) : undefined,
      extraCatalogIssue: decisions.message,
    },
  };
}
