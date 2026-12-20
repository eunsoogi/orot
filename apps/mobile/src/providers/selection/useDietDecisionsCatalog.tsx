import { FeatureCatalogRefreshButton } from './SettingsFeatureCatalogAction';
import { calendarDecisionsProviderLabel } from '../../calendarModelSettings/calendarDecisionsPresentation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { voiceSettingsStore as voice } from '../../voiceSettings/voiceSettingsStore';
import { calendarDecisionsModel } from '@orot/provider-openai';
import { readOpenAiDecisionsWitness } from '../calendarDecisions/openAiDecisionsCatalog';
import { createMealPhotoDecisionsOption } from '../calendarDecisions/mealPhotoDecisionsAdapter';
import {
  loadCatalogDietDecisionsOptions,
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
  const projection = useRef(0);
  const owner = useRef<AbortController | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let generation = 0;
    const controller = new AbortController();
    owner.current = controller;
    async function sync(revision: number, current: () => boolean) {
      const stamp = ++projection.current;
      const catalog = await readOpenAiDecisionsWitness(revision, 'adoption');
      if (stamp !== projection.current || !current()) return;
      const option =
        catalog &&
        createMealPhotoDecisionsOption(
          calendarDecisionsModel,
          revision,
          catalog,
        );
      setOptions(option ? [option] : []);
    }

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
          const current = () =>
            !controller.signal.aborted && generation === captured;
          if (current()) {
            setConnected(value.connected);
            if (value.connected)
              sync(value.revision, current).catch(() => undefined);
          }
        },
        () => undefined,
      );
    }
    const stop = voice.subscribe(update);
    const stopSettlement = voice.subscribeOpenAiCatalogSettlement?.(
      settlement => {
        if (settlement.denied) {
          // A pending read or refresh cannot republish a denied account's row.
          projection.current += 1;
          request.current?.abort();
          request.current = undefined;
          setRefreshing(false);
          setMessage(t('modelSettings.modelLoadFailed'));
        }
        setOptions(items =>
          items.filter(item => settlement.retains(item.modelId)),
        );
      },
    );
    update();
    return () => {
      controller.abort();
      request.current?.abort();
      stopSettlement?.();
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
    projection.current += 1;
    const owns = () => !live.signal.aborted && request.current === run;
    const current = () => owns() && !run.signal.aborted;
    const timeout = setTimeout(() => run.abort(), 15_000);
    setRefreshing(true);
    setMessage('');
    try {
      const account = await voice.accountStatus();
      if (!current() || !account.connected) return;
      const result = await voice.refreshMenuResponsesCatalog(
        run.signal,
        current,
      );
      if (
        !current() ||
        result.revision !== account.revision ||
        !voice.accountRevisionMatches(account.revision)
      )
        return;
      const catalog = await readOpenAiDecisionsWitness(
        result.revision,
        'adoption',
      );
      if (!current()) return;
      const option =
        catalog &&
        createMealPhotoDecisionsOption(
          calendarDecisionsModel,
          result.revision,
          catalog,
        );
      const fresh = option ? [option] : [];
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
  const [options, setOptions] = useState<readonly ProviderSelectionOption[]>(
    [],
  );
  useEffect(() => {
    if (!enabled) return;
    let retired = false;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      setOptions([]);
      loadCatalogDietDecisionsOptions().then(
        next => {
          if (!retired && generation === current) setOptions(next);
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
  return enabled ? options : [];
}

/** Compose with the shared selector; no control or route is added to Menu. */
export function useDietDecisionsPicker(
  enabled: boolean,
  base: readonly ProviderSelectionOption[],
) {
  const decisions = useDietDecisionsCatalog(enabled);
  const closedCatalogOptions = useCatalogDietDecisions(enabled);
  return {
    options: enabled
      ? [...base, ...decisions.options, ...closedCatalogOptions]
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
