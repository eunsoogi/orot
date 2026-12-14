import { type ComponentRef, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  findNodeHandle,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { t } from '../i18n';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { liveVoiceSelectBoxInset } from './LiveVoiceCatalogSelect';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import {
  loadLiveResponsesSettings,
  revokeLiveResponsesSettings,
  type LiveResponsesSettings,
} from './liveResponsesSettings';

const loading = { kind: 'loading' } as const;

/** Settings presentation of the Live tools grant. Review reuses the pair Save
 * (one sheet); turning off only revokes this grant and never deletes records. */
export function LiveToolsConsentStatus({
  revision,
  completedReview,
  unavailableOffline = false,
  reviewDisabled,
  onReview,
}: {
  readonly revision: number;
  readonly completedReview?: {
    readonly revision: number;
    readonly backend: LiveResponsesBackend;
  };
  readonly unavailableOffline?: boolean;
  readonly reviewDisabled: boolean;
  readonly onReview: () => void;
}) {
  const [loaded, setLoaded] = useState<{
    revision: number;
    settings: LiveResponsesSettings;
  }>();
  const settings = loaded?.revision === revision ? loaded.settings : loading;
  const [reload, setReload] = useState(0);
  const [turningOff, setTurningOff] = useState(false);
  const [failed, setFailed] = useState(false);
  const [turnedOff, setTurnedOff] = useState(0);
  const status = useRef<ComponentRef<typeof View>>(null);
  const disable = useRef<ComponentRef<typeof View>>(null);
  const reviewingRevision = useRef<number | undefined>(undefined);
  const focusedReview = useRef<typeof completedReview>(undefined);
  useEffect(() => {
    if (settings.kind === 'consent-required' && settings.current())
      reviewingRevision.current = revision;
    if (
      settings.kind !== 'active' ||
      !settings.current() ||
      completedReview?.revision !== revision ||
      completedReview?.backend !== settings.nativeGrant.backendModel ||
      reviewingRevision.current !== revision ||
      focusedReview.current === completedReview
    )
      return;
    const handle = disable.current && findNodeHandle(disable.current);
    if (!handle) return;
    reviewingRevision.current = undefined;
    focusedReview.current = completedReview;
    AccessibilityInfo.setAccessibilityFocus(handle);
  }, [completedReview, revision, settings]);
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    loadLiveResponsesSettings(undefined, 'settings-presentation')
      .catch((): LiveResponsesSettings => ({ kind: 'unavailable' }))
      .then(value => {
        if (!active) return;
        setLoaded({ revision, settings: value });
        if (value.kind === 'active' || value.kind === 'consent-required')
          stop = value.subscribe(() => setReload(next => next + 1));
      });
    return () => {
      active = false;
      stop?.();
    };
  }, [revision, reload]);
  useEffect(() => {
    if (!turnedOff || settings.kind !== 'consent-required') return;
    // iOS does not implement accessibilityLiveRegion; announce once, then
    // move focus to the status that replaced the removed button. Consume the
    // turn-off so a later reload of the same status stays silent.
    setTurnedOff(0);
    if (Platform.OS === 'ios')
      AccessibilityInfo.announceForAccessibility(
        t('modelSettings.liveResponsesDisabled'),
      );
    const node = status.current && findNodeHandle(status.current);
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }, [turnedOff, settings]);
  const turnOff = async () => {
    setTurningOff(true);
    setFailed(false);
    try {
      await revokeLiveResponsesSettings();
      setTurnedOff(next => next + 1);
      setReload(next => next + 1);
    } catch {
      setFailed(true);
    } finally {
      setTurningOff(false);
    }
  };
  const confirmOff = () =>
    Alert.alert(
      t('modelSettings.liveResponsesDisableConfirmTitle'),
      t('modelSettings.liveResponsesDisableConfirmBody'),
      [
        { text: t('modelSettings.cancel'), style: 'cancel' },
        {
          text: t('modelSettings.liveResponsesDisableConfirm'),
          onPress: () => {
            turnOff();
          },
        },
      ],
    );
  if (settings.kind === 'loading')
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.group, styles.loading]}
        testID="live-tools-consent-status-placeholder"
      />
    );
  if (settings.kind === 'off') return null;
  const required = settings.kind === 'consent-required';
  const hasGrant = !required || settings.hasGrant;
  const searchUpgrade = required && settings.searchUpgrade;
  const label = t(
    searchUpgrade
      ? 'modelSettings.liveToolsSearchConsentLabel'
      : 'modelSettings.liveToolsConsentRequiredLabel',
  );
  const body = t(
    searchUpgrade
      ? 'modelSettings.liveToolsSearchConsent'
      : 'modelSettings.liveToolsConsentRequired',
  );
  return (
    <View style={styles.group} testID="live-tools-consent-status">
      {required ? (
        <View
          ref={status}
          accessible
          accessibilityRole="text"
          accessibilityLabel={[label, body.replace('\n', ' ')].join('. ')}
          testID="live-tools-consent-required"
        >
          <Text style={styles.label}>{label}</Text>
          <Text>{body}</Text>
        </View>
      ) : null}
      {required ? (
        <Button
          title={t('modelSettings.liveToolsReviewAction')}
          accessibilityHint={t(
            unavailableOffline
              ? 'modelSettings.liveToolsReviewRefreshRequired'
              : 'modelSettings.liveToolsReviewHint',
          )}
          variant="secondary"
          testID="live-tools-review"
          disabled={reviewDisabled || turningOff}
          onPress={onReview}
        />
      ) : null}
      {required && unavailableOffline ? (
        <Text>{t('modelSettings.liveToolsReviewRefreshRequired')}</Text>
      ) : null}
      {settings.kind === 'unavailable' ? (
        <Text accessibilityRole="alert">
          {t('modelSettings.liveResponsesUnavailable')}
        </Text>
      ) : null}
      {hasGrant ? (
        <Button
          ref={disable}
          title={t('modelSettings.liveResponsesDisable')}
          accessibilityHint={t('modelSettings.liveResponsesDisableHint')}
          variant="secondary"
          testID="live-tools-disable"
          busy={turningOff}
          disabled={turningOff}
          onPress={confirmOff}
        />
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert">
          {t('modelSettings.liveResponsesDisableFailed')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: appSpacing.sm,
    paddingHorizontal: liveVoiceSelectBoxInset,
    paddingBottom: appSpacing.sm,
  },
  loading: { minHeight: 96 },
  label: { fontWeight: '600' },
});
