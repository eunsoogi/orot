import { useContext, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { PageHeading } from '../../layout/PageHeading';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { t } from '../../i18n';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import type { NavigationRoute } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { OverviewRecentChangesRegistration } from './overviewRecentChangesRegistration';

const noSubscribe = () => () => {};
function periodLabel([first, last]: readonly [string, string]) {
  return first === last ? first : `${first}–${last}`;
}

export function OverviewRecentChangesRoute({
  route,
}: {
  readonly route: NavigationRoute<AppNavigationRoute>;
}) {
  const registration = useContext(OverviewRecentChangesRegistration);
  const value = useSyncExternalStore(
    registration?.subscribe ?? noSubscribe,
    () => registration?.get(route),
  );
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <View style={styles.content} testID="overview-recent-changes-detail">
      <PageHeading accessibilityFocusKey={route.key}>
        {t('overview.recentChanges')}
      </PageHeading>
      {value?.kind === 'ready' ? (
        <>
          <Text
            style={appTypography.caption}
            testID="overview-recent-changes-period"
          >
            {t('overview.recentChangesPeriod', {
              previous: periodLabel(value.previous),
              recent: periodLabel(value.recent),
            })}
          </Text>
          {value.findings.map(finding => (
            <Text key={finding.metric} style={appTypography.body}>
              {finding.sentence}
            </Text>
          ))}
        </>
      ) : (
        <Text style={appTypography.body}>
          {t(
            value?.kind === 'empty'
              ? 'overview.recentChangesEmpty'
              : 'overview.recentChangesUnavailable',
          )}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: appSpacing.md,
    paddingHorizontal: appSpacing.xl,
    paddingTop: appSpacing.lg,
  },
});
