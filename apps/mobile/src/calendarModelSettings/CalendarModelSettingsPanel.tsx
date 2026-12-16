import { calendarApiProvider } from './calendarCatalogCache';
import { readCalendarCatalogDisplay } from './readCalendarCatalogDisplay';
import type { CalendarModelSettingsPanelProps } from './CalendarModelSettingsPanel.types';
import { refreshCalendarModels } from './refreshCalendarModels';
import { useCalendarModelConfirmation } from './useCalendarModelConfirmation';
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
import { resolveProviderSelection } from '../providers/selection/providerSelection';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { savedApiKeySelectionOption } from '../providers/apiKey/apiKeySelectionOptions';
import { calendarModelRequirements as requirements } from './CalendarApiCatalogChoices';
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
  const [apiOptions, setApiOptions] = useState<ProviderSelectionOption[]>([]);
  const [displayedApiOptions, setDisplayedApiOptions] = useState<
    ProviderSelectionOption[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const accountRevision = useRef<number | null>(null);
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
        if (active) {
          setLoadError(true);
          setMessage(t('modelSettings.accountReadFailed'));
        }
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
          const catalog = await readCalendarCatalogDisplay(
            services,
            status.revision,
            scope.signal,
            current,
          );
          if (!current()) return;
          setDisplayedApiOptions(catalog);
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
  }, [services, calendarModelStore, voiceSettingsStore]);
  useEffect(() => {
    onBusyChange(pending !== null || saving);
    onStateChange?.(
      { hasPendingSelection: pending !== null, isSavingSelection: saving },
      true,
    );
  }, [pending, saving, onBusyChange, onStateChange]);
  const all = [...options, ...apiOptions];
  const current = all.find(
    option =>
      option.provider.id === pending?.provider.id &&
      option.modelId === pending.modelId,
  );
  const resolution = pending
    ? resolveProviderSelection(
        { providerId: pending.provider.id, modelId: pending.modelId },
        all,
        requirements,
      )
    : null;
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
          reason: canConfirm ? null : t('modelSettings.accountReadFailed'),
          onSave: confirm,
        }
      : undefined,
  );
  const hasDock = useCalendarModelActions(
    pending !== null,
    saving,
    resolution?.ok === true && !loadError,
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
  // A saved API-key choice stays visible read-only while its catalog is unavailable.
  const savedReadOnly = savedOption
    ? undefined
    : savedApiKeySelectionOption(saved, apiKeyCatalog?.states);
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
          displayedApiOptions,
          savedReadOnly,
          savedOption,
          pending,
          saved,
          connected,
          apiOptions,
          refreshing,
        }}
        section={featureSection}
        refresh={refresh}
        choose={setPending}
      />
      {disclosureSheet}
      {message ? <Text accessibilityRole="alert">{message}</Text> : null}
      {pending ? (
        <ProviderSelectionConfirmation
          inlineConsent={false}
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
