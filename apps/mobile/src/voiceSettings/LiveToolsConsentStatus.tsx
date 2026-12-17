import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { liveToolsConsentStatusStyles as styles } from './liveToolsConsentStatusStyles';
import {
  loadLiveResponsesSettings,
  type LiveResponsesSettings,
} from './liveResponsesSettings';

import {
  captureLiveResponsesOwner,
  observeLiveResponsesSettings,
} from './liveResponsesSettingsState';
const loading = { kind: 'loading' } as const;
export function LiveToolsConsentStatus({
  revision,
  unavailableOffline = false,
  reviewDisabled,
  showReview = true,
  onReview,
}: {
  readonly revision: number;
  readonly unavailableOffline?: boolean;
  readonly reviewDisabled: boolean;
  readonly showReview?: boolean;
  readonly onReview: () => void;
}) {
  const [loaded, setLoaded] = useState<{
    revision: number;
    settings: LiveResponsesSettings;
    ownerCurrent?: () => boolean;
  }>();
  const presented = useRef<typeof loaded>(undefined);
  useLayoutEffect(() => {
    presented.current = loaded?.revision === revision ? loaded : undefined;
    return () => {
      presented.current = undefined;
    };
  }, [loaded, revision]);
  const snapshot = loaded?.revision === revision ? loaded.settings : loading;
  const retired =
    snapshot.kind === 'active' || snapshot.kind === 'consent-required'
      ? !snapshot.current()
      : snapshot.kind === 'unavailable' && loaded?.ownerCurrent?.() === false;
  const settings = retired ? loading : snapshot;
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const current = captureLiveResponsesOwner();
    const ownerCurrent = current() ? current : undefined;
    loadLiveResponsesSettings(undefined, 'settings-presentation')
      .catch((): LiveResponsesSettings => ({ kind: 'unavailable' }))
      .then(value => {
        if (!active) return;
        setLoaded({ revision, settings: value, ownerCurrent });
        const refresh = () => {
          presented.current = undefined;
          setLoaded(undefined);
          setReload(next => next + 1);
        };
        if (value.kind === 'active' || value.kind === 'consent-required')
          stop = value.subscribe(refresh);
        else if (value.kind === 'unavailable' && ownerCurrent?.())
          stop = observeLiveResponsesSettings(ownerCurrent)(refresh);
      });
    return () => {
      active = false;
      stop?.();
    };
  }, [revision, reload]);
  const controlsCurrent = () =>
    loaded !== undefined &&
    presented.current === loaded &&
    settings.kind === 'consent-required' &&
    settings.current();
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
  if (settings.kind === 'off' || settings.kind === 'active') return null;
  const required = settings.kind === 'consent-required';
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
          accessible
          accessibilityRole="text"
          accessibilityLabel={[label, body.replace('\n', ' ')].join('. ')}
          testID="live-tools-consent-required"
        >
          <Text style={styles.label}>{label}</Text>
          <Text>{body}</Text>
        </View>
      ) : null}
      {required && showReview ? (
        <Button
          title={t('modelSettings.liveToolsReviewAction')}
          accessibilityHint={t(
            unavailableOffline
              ? 'modelSettings.liveToolsReviewRefreshRequired'
              : 'modelSettings.liveToolsReviewHint',
          )}
          variant="secondary"
          testID="live-tools-review"
          disabled={reviewDisabled}
          onPress={() => {
            if (controlsCurrent()) onReview();
          }}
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
    </View>
  );
}
