import { useCallback, useContext, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { PageHeading } from '../../layout/PageHeading';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { t } from '../../i18n';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import type { NavigationRoute } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { useRecentComparisonSourceSheet } from './useRecentComparisonSourceSheet';
import { ConversationSourcePill } from '../../ragConversation/ConversationSourcePill';
import { OverviewChangeSentence } from './OverviewChangeSentence';
import { OverviewWidgetHeading } from './OverviewWidgetHeading';
import { overviewMetricTitle } from './overviewMetricPresentation';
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
  const current = useCallback(
    () => !!value && registration?.current(route, value) === true,
    [registration, route, value],
  );
  const sourceSheet = useRecentComparisonSourceSheet(
    current,
    registration?.readSource,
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
    <>
      <View
        accessibilityElementsHidden={sourceSheet.visible}
        importantForAccessibility={
          sourceSheet.visible ? 'no-hide-descendants' : 'auto'
        }
        style={[pageStyle, overviewMetricStyles.sections, styles.content]}
        testID="overview-recent-changes-detail"
      >
        <PageHeading accessibilityFocusKey={route.key}>
          {t('overview.recentChanges')}
        </PageHeading>
        {value?.kind === 'ready' ? (
          value.findings.map(({ metric, sentence, spans, source }) => {
            const title = overviewMetricTitle(metric);
            return (
              <View
                key={metric}
                style={card}
                testID={`overview-recent-change-card-${metric}`}
              >
                <View
                  accessible
                  style={overviewMetricStyles.metricSummary}
                  accessibilityRole="text"
                  accessibilityLabel={`${title}. ${sentence}`}
                >
                  <OverviewWidgetHeading
                    accessible={false}
                    testID={`overview-recent-change-heading-${metric}`}
                    title={title}
                  />
                  <OverviewChangeSentence
                    spans={spans}
                    testID={`overview-recent-change-sentence-${metric}`}
                  />
                </View>
                {source && registration ? (
                  <ConversationSourcePill
                    label={`${title} · ${t('dailyReport.sources')}`}
                    caption={t('dailyReport.sources')}
                    disabled={!current() || !source.ownerCurrent()}
                    icon="doc.text"
                    wrapCaption
                    testID={`overview-recent-change-source-${metric}`}
                    onPress={() => sourceSheet.open(source)}
                  />
                ) : null}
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
      {sourceSheet.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: appSpacing.lg },
});
