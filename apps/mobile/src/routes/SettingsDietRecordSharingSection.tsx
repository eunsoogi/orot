import { useEffect, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import {
  readSavedMealRecordSettings,
  subscribeSavedMealRecordSettings,
  type SavedMealRecordSettings,
} from '../agent/execution/savedMealRecordSettings';
import { t } from '../i18n';
import { SettingsMemoryControl } from './SettingsMemoryControl';

/**
 * "식단 기록 공유": a plain preference. Changing it asks for no consent and stores none;
 * without a consent that names meal records it stays off and says where to give one.
 */
export function SettingsDietRecordSharingSection() {
  const focused = useIsFocused();
  const [value, setValue] = useState<SavedMealRecordSettings | null>(null);
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!focused) return;
    const controller = new AbortController();
    const { signal } = controller;
    const refresh = () => {
      controller.abort();
      setRevision(count => count + 1);
    };
    const stop = subscribeSavedMealRecordSettings(refresh, refresh);
    // What is shown stays until the new answer arrives, and after an unreadable one.
    readSavedMealRecordSettings(signal)
      .catch(() => null)
      .then(next => {
        if (signal.aborted) return;
        if (next) setValue(next);
        setChecking(false);
      });
    return () => {
      controller.abort();
      stop();
    };
  }, [focused, revision]);

  const change = async (next: boolean) => {
    if (value?.kind !== 'switch' || !value.isCurrent()) return;
    setSaving(true);
    setError(false);
    try {
      await value.write(next);
      setValue({ ...value, on: next });
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  const copy = t('modelSettings.consentMealRecords');
  const unknown = value
    ? undefined
    : t(
        checking
          ? 'settings.dietRecordSharing.checking'
          : 'settings.dietRecordSharing.unavailable',
      );
  return (
    <SettingsMemoryControl
      title={t('modelSettings.consentMealRecordsTitle')}
      description={
        value?.kind === 'no-transfer'
          ? [t('settings.dietRecordSharing.onDevice')]
          : unknown
            ? [copy, unknown]
            : [copy]
      }
      testID="settings-diet-record-sharing"
      value={
        value?.kind === 'switch'
          ? value.on
          : value
            ? value.kind === 'no-transfer'
            : undefined
      }
      unavailablePresentation="inactive-switch"
      disabled={saving || !focused || value?.kind !== 'switch'}
      onValueChange={next => {
        change(next).catch(() => undefined);
      }}
      status={
        error
          ? t('settings.dietRecordSharing.saveFailed')
          : value?.kind === 'needs-consent'
            ? t('settings.dietRecordSharing.needsConsent')
            : undefined
      }
      error={error}
    />
  );
}
