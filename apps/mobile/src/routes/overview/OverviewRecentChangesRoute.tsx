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
import { OverviewChangeSentence } from './OverviewChangeSentence';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';
import {
  overviewMetricSymbol,
  overviewMetricTitle,
} from './overviewMetricPresentation';
import { overviewMetricStyles } from './overviewMetricStyles';
import { OverviewRecentChangesRegistration } from './overviewRecentChangesRegistration';
import { useOverviewPageStyle } from './useOverviewPageStyle';

const noSubscribe = () => () => {};
const card = [
  overviewMetricStyles.card,
  overviewMetricStyles.metricWidgetShell,
];

/** The navigation scene owns scrolling and Back clearance, even at large text sizes. */
export function OverviewRecentChangesRoute({
  route,
}: {
  readonly route: NavigationRoute<AppNavigationRoute>;
}) {
  const registration = useContext(OverviewRecentChangesRegistration);
  const pageStyle = useOverviewPageStyle();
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
    <View
      style={[pageStyle, overviewMetricStyles.sections, styles.content]}
      testID="overview-recent-changes-detail"
    >
      <PageHeading accessibilityFocusKey={route.key}>
        {t('overview.recentChanges')}
      </PageHeading>
      {value?.kind === 'ready' ? (
        value.findings.map(({ metric, sentence, spans }) => {
          const title = overviewMetricTitle(metric);
          return (
            <View
              accessible
              accessibilityRole="text"
              accessibilityLabel={`${title}. ${sentence}`}
              key={metric}
              style={card}
              testID={`overview-recent-change-card-${metric}`}
            >
              <OverviewWidgetHeading
                accessible={false}
                symbol={overviewMetricSymbol(metric)}
                testID={`overview-recent-change-heading-${metric}`}
                title={title}
              />
              <OverviewChangeSentence
                spans={spans}
                testID={`overview-recent-change-sentence-${metric}`}
              />
            </View>
          );
        })
      ) : (
        <View style={card} testID="overview-recent-change-card-status">
          <Text style={appTypography.body}>
            {t(
              value?.kind === 'empty'
                ? 'overview.recentChangesEmpty'
                : 'overview.recentChangesUnavailable',
            )}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: appSpacing.lg },
});
