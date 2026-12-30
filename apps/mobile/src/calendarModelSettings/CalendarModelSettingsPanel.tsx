import {
  calendarPendingChoice,
  readOnlyCalendarOption,
  useCalendarSelectableOptions,
} from './useCatalogCalendarOption';
import { calendarApiProvider } from './calendarCatalogCache';
import type { CalendarModelSettingsPanelProps } from './CalendarModelSettingsPanel.types';
import { refreshCalendarModels } from './refreshCalendarModels';
import { useCalendarModelConfirmation } from './useCalendarModelConfirmation';
import { useOpenAiCalendarOptions } from './useOpenAiCalendarOptions';
import { useEffect, useRef, useState } from 'react';
import { useFeatureModelCommit } from '../providers/selection/FeatureModelCommitSurface';
import { useCalendarModelActions } from './useCalendarModelActions';
import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection/types';
import { CalendarModelCatalog } from './CalendarModelCatalog';
import ProviderSelectionConfirmation from '../providers/selection/ProviderSelectionConfirmation';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
/** All three destinations share a separate selection, never the conversation store. */
export function CalendarModelSettingsPanel({
  options,
  chatGPTSetup,
  apiKeyCatalog,
  onBusyChange,
  featureSection,
  onStateChange,
}: CalendarModelSettingsPanelProps) {
  const services = useModelSettingsServices();
  const { calendar: calendarModelStore, voice: voiceSettingsStore } = services;
  const [connected, setConnected] = useState(false);
  const [saved, setSaved] = useState<ProviderSelection | null>(null);
  const [pending, setPending] = useState<ProviderSelectionOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const accountRevision = useRef<number | null>(null);
  const catalog = useOpenAiCalendarOptions(
    services,
    [controller, accountRevision, setRefreshing, setPending],
    saved,
  );
  const { setApiOptions, setDisplayedApiOptions, loadDisplayed } = catalog;
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    const scope = new AbortController();
    // A replacement owner cannot inherit the old account's catalog or draft.
    accountRevision.current = null;
    setSaved(null);
    setPending(null);
    setApiOptions([]);
    setDisplayedApiOptions([]);
    setLoading(true);
    setLoadError(false);
    setConnected(false);
    setRefreshing(false);
    setSaving(false);
    setMessage('');
    calendarModelStore
      .load()
      .then(value => {
        if (active) setSaved(value);
      })
      .catch(() => {
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    // Read only connection status, never credential contents; late account reads cannot revive old state.
    const loadAccount = async () => {
      const version = generation.current;
      try {
        const status = await voiceSettingsStore.accountStatus();
        if (!active || version !== generation.current) return;
        if (status.connected) {
          const current = () => active && version === generation.current;
          await loadDisplayed(status.revision, scope.signal, current);
          if (!current()) return;
        }
        setConnected(status.connected);
      } catch {
        if (active && version === generation.current) setConnected(false);
      }
    };
    loadAccount();
    const unsubscribe = voiceSettingsStore.subscribe(() => {
      generation.current += 1;
      controller.current?.abort();
      accountRevision.current = null;
      setConnected(false);
      loadAccount();
      setRefreshing(false);
      setApiOptions([]);
      setDisplayedApiOptions([]);
      setPending(value =>
        value?.provider.id === calendarApiProvider ? null : value,
      );
    });
    const invalidate = () => {
      generation.current += 1;
      controller.current?.abort();
    };
    return () => {
      active = false;
      scope.abort();
      invalidate();
      unsubscribe();
    };
  }, [
    calendarModelStore,
    voiceSettingsStore,
    setApiOptions,
    setDisplayedApiOptions,
    loadDisplayed,
  ]);
  useEffect(() => {
    onBusyChange(pending !== null || saving);
    onStateChange?.(
      { hasPendingSelection: pending !== null, isSavingSelection: saving },
      true,
    );
  }, [pending, saving, onBusyChange, onStateChange]);
  const all = useCalendarSelectableOptions(
    options,
    catalog.apiOptions,
    setPending,
  );
  const { current, resolution } = calendarPendingChoice(all, pending);
  async function refresh() {
    if (refreshing || !connected) return;
    await refreshCalendarModels({
      services,
      generation,
      controller,
      accountRevision,
      setRefreshing,
      setApiOptions,
      setDisplayedApiOptions,
      setMessage,
    });
  }
  const { confirm, disclosureSheet } = useCalendarModelConfirmation({
    services,
    pending,
    current,
    resolution,
    generation,
    accountRevision,
    saving,
    loadError,
    setSaving,
    setSaved,
    setPending,
    setMessage,
  });
  const canConfirm = resolution?.ok === true && !loadError;
  const featureCommit = useFeatureModelCommit(
    featureSection?.active && pending
      ? {
          label: t('modelSettings.confirmLanguage'),
          id: 'confirm-calendar-model',
          testID: 'provider-selection-confirm',
          blocked: !canConfirm,
          busy: saving,
          onSave: confirm,
        }
      : undefined,
  );
  const hasDock = useCalendarModelActions(
    pending !== null,
    saving,
    canConfirm,
    confirm,
    () => setPending(null),
    !featureCommit && (featureSection?.active ?? true),
    !featureSection,
  );
  const savedOption = all.find(
    option =>
      option.provider.id === saved?.providerId &&
      option.modelId === saved.modelId,
  );
  const savedReadOnly = readOnlyCalendarOption(
    saved,
    savedOption,
    apiKeyCatalog,
  );
  const footer =
    !featureSection && loadError
      ? t('modelSettings.accountReadFailed')
      : message;
  return (
    <View testID="calendar-model-settings">
      <CalendarModelCatalog
        data={{
          options,
          all,
          chatGPTSetup,
          apiKeyCatalog,
          loading: loading || loadError,
          saving,
          displayedApiOptions: catalog.displayedApiOptions,
          savedReadOnly,
          savedOption,
          pending,
          saved,
          connected,
          apiOptions: catalog.apiOptions,
          allowsOpenAiChoice: catalog.allowsOpenAiChoice,
          refreshing,
        }}
        section={featureSection}
        refresh={refresh}
        choose={setPending}
      />
      {disclosureSheet}
      {footer ? <Text accessibilityRole="alert">{footer}</Text> : null}
      {pending ? (
        <ProviderSelectionConfirmation
          describeTransfer={false}
          hideHelperCopy={Boolean(featureSection)}
          summaryAbove
          hasActionDock={featureCommit || hasDock}
          option={current ?? pending}
          blockedMessage={
            featureCommit || canConfirm
              ? null
              : t('modelSettings.accountReadFailed')
          }
          canConfirm={canConfirm}
          saving={saving}
          onConfirm={confirm}
          onCancel={() => setPending(null)}
          allowInlineCancel={!featureSection}
        />
      ) : null}
    </View>
  );
}
