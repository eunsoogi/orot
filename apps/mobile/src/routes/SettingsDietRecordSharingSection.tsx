import { useCallback, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { readMealRecordSharingWithoutDestination } from '../agent/execution/readMealRecordSharingWithoutDestination';
import { SettingsMemoryControl } from './SettingsMemoryControl';
import {
  readSavedMealRecordSettings,
  subscribeSavedMealRecordSettings,
} from '../agent/execution/savedMealRecordSettings';
import { conversationTransmissionCopy } from '../agent/execution/conversationTransmissionDisclosure';
import { disclosedInformation } from '../agent/execution/settingsDisclosureSummary';
import { useSettingsDisclosure } from '../agent/execution/useSettingsDisclosure';
import { apiKeySelectionNotices } from '../providers/apiKey/ApiKeyVendorNotices';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';

type Operation = { phase: 'review' | 'commit' };

type Saved = NonNullable<
  Awaited<ReturnType<typeof readSavedMealRecordSettings>>
>;

/** The Diet page edits only the current saved Conversation owner's text-only permission. */
export function SettingsDietRecordSharingSection({
  onOpenPrivacyPolicy,
}: {
  readonly onOpenPrivacyPolicy?: () => void;
} = {}) {
  const focused = useIsFocused();
  const [value, setValue] = useState<Saved | null>(null);
  const [noDestination, setNoDestination] =
    useState<
      Awaited<ReturnType<typeof readMealRecordSharingWithoutDestination>>
    >(null);
  const [checking, setChecking] = useState(true);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const scope = useRef<AbortController | null>(null);
  const operation = useRef<Operation | null>(null);
  const { confirmDisclosure, disclosureSheet } = useSettingsDisclosure();
  const refresh = useCallback(() => setRevision(v => v + 1), []);
  useEffect(() => {
    if (!focused) return;
    const controller = new AbortController();
    const { signal } = controller;
    scope.current = controller;
    let unsubscribe: null | (() => void) = null;
    setValue(null);
    setNoDestination(null);
    setChecking(true);
    setSaving(false);
    const invalidate = () => {
      controller.abort();
      operation.current = null;
      setSaving(false);
      refresh();
    };
    const unsubscribeSelection = subscribeSavedMealRecordSettings(
      invalidate,
      refresh,
    );
    (async () => {
      // A verified device-local or absent selection takes precedence over any
      // historical consent. This check does not change selection or grants.
      const proof = await readMealRecordSharingWithoutDestination(signal);
      if (signal.aborted) return;
      if (proof?.current()) {
        setNoDestination(proof);
        setChecking(false);
        return;
      }
      const next = await readSavedMealRecordSettings(signal);
      if (signal.aborted) return;
      if (!next?.isCurrent()) {
        setChecking(false);
        return;
      }
      unsubscribe =
        next.subscribe?.(() => {
          if (operation.current?.phase !== 'commit') invalidate();
        }) ?? null;
      if (next.isCurrent()) setValue(next);
      setChecking(false);
    })().catch(() => {
      if (!signal.aborted) setChecking(false);
    });
    return () => {
      controller.abort();
      unsubscribeSelection();
      unsubscribe?.();
      if (scope.current === controller) {
        scope.current = null;
        operation.current = null;
      }
    };
  }, [focused, refresh, revision]);
  const copy = t('modelSettings.consentMealRecords');
  const choose = (next: boolean) => {
    const captured = scope.current;
    if (
      !focused ||
      !captured ||
      captured.signal.aborted ||
      !value?.isCurrent() ||
      !value.canChange(next) ||
      operation.current
    )
      return;
    const pending: Operation = { phase: 'review' };
    operation.current = pending;
    setSaving(true);
    setError(false);
    const isCurrent = () =>
      scope.current === captured &&
      !captured.signal.aborted &&
      operation.current === pending;
    (async () => {
      try {
        if (next) {
          const allowed = await confirmDisclosure(
            {
              ...value.selected,
              recipient: value.recipient,
              subtitle: t('medicalAppointments.inferenceDisclosure.title'),
              ...disclosedInformation([{ kind: 'meal-records', text: copy }]),
              notice: conversationTransmissionCopy('conversation').notice,
              vendorNotices: apiKeySelectionNotices(value.selected.providerId),
            },
            captured.signal,
          );
          if (!allowed || !isCurrent() || !value.isCurrent()) return;
        }
        pending.phase = 'commit';
        await value.write(next, isCurrent);
      } catch {
        if (isCurrent()) setError(true);
      } finally {
        if (isCurrent()) {
          operation.current = null;
          setSaving(false);
          if (pending.phase === 'commit') refresh();
        }
      }
    })();
  };
  // Partial or unverified grants cannot honestly be represented as Off.
  // The shared row always owns the info affordance and the control position.
  const known =
    value && !value.partial && !value.searchFault ? value : undefined;
  const scopeStatus = [
    value?.partial ? t('settings.dietRecordSharing.partial') : '',
    value?.searchFault ? t('settings.dietRecordSharing.searchUnavailable') : '',
  ]
    .filter(Boolean)
    .join('\n');
  const localOrAbsent = noDestination?.current() ? noDestination : undefined;
  const status =
    scopeStatus ||
    (!known && !localOrAbsent
      ? t(
          checking
            ? 'settings.dietRecordSharing.checking'
            : 'settings.dietRecordSharing.unavailable',
        )
      : undefined);
  return (
    <>
      <SettingsMemoryControl
        title={t('modelSettings.consentMealRecordsTitle')}
        description={
          localOrAbsent?.enabled
            ? [t('settings.dietRecordSharing.onDevice')]
            : status
              ? [copy, status]
              : [copy]
        }
        testID="settings-diet-record-sharing"
        value={known?.enabled ?? localOrAbsent?.enabled}
        unavailablePresentation="inactive-switch"
        disabled={saving || !focused || !known?.canChange(!known.enabled)}
        onValueChange={choose}
        status={error ? t('settings.dietRecordSharing.saveFailed') : undefined}
        error={error}
      />
      {value?.searchFault ? (
        onOpenPrivacyPolicy ? (
          <AppButton
            variant="neutral"
            title={t('settings.privacyPolicy')}
            onPress={onOpenPrivacyPolicy}
            testID="diet-record-sharing-open-privacy"
          />
        ) : null
      ) : value?.partial ? (
        <AppButton
          variant="neutral"
          title={t('settings.dietRecordSharing.turnOff')}
          disabled={saving || !focused || !value.canChange(false)}
          onPress={() => choose(false)}
          testID="diet-record-sharing-partial-off"
        />
      ) : null}
      {disclosureSheet}
    </>
  );
}
