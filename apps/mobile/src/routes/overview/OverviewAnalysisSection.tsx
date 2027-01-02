import { type ReactElement, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useAssistantAppearance } from '../../assistantAppearance/AssistantAppearanceProvider';
import { defaultAssistantName } from '../../assistantAppearance/appearance';
import { t } from '../../i18n';
import { useLaidOutSize } from '../../layout/useLaidOutSize';
import { AppText as Text } from '../../layout/AppText';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { OverviewArtifactHeading } from './OverviewArtifactHeading';
import { OverviewReportInGridCard } from './OverviewReportGridCard';

type AnalysisChoice = 'possibilities' | 'health-summary';

const minimumTwoLauncherWidth = 600;

/** Owns only presentation: mounted report owners supply already-authorized content. */
export function OverviewAnalysisSection({
  daily,
  widgets,
  reports,
}: {
  readonly daily?: ReactElement;
  readonly widgets: readonly AnalysisChoice[];
  readonly reports: Readonly<Record<AnalysisChoice, ReactElement | undefined>>;
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const host = useLaidOutSize(size => setWidth(size.width));
  // Measure the launcher lane after app gutters and the navigation rail. Window
  // width only guards a fold before the new lane measurement arrives.
  const twoColumns =
    Math.min(width, windowWidth) >= minimumTwoLauncherWidth && fontScale < 1.45;
  const appearance = useAssistantAppearance();
  return daily || widgets.length > 0 ? (
    <View style={styles.analysis} testID="overview-analysis-section">
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {t('overview.assistantAnalysis', {
          name: appearance?.value?.name || defaultAssistantName,
        })}
      </Text>
      {daily}
      {widgets.length > 0 ? (
        <View
          ref={host}
          testID="overview-report-launchers"
          onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
          style={[
            styles.launchers,
            daily && styles.launchersAfterDaily,
            twoColumns && styles.launchersRow,
          ]}
        >
          {widgets.map(metric => (
            <View
              key={metric}
              testID={`overview-metric-tile-${metric}`}
              style={[styles.launcher, twoColumns && styles.launcherColumn]}
            >
              <View
                testID={
                  metric === 'possibilities'
                    ? 'overview-disease-widget-slot'
                    : 'overview-summary-widget-slot'
                }
                style={styles.launcherSlot}
              >
                <OverviewReportInGridCard.Provider value>
                  {reports[metric] ??
                    // The Health Pattern Finder slot has no saved-report
                    // heading: Health Record Summary was removed.
                    (metric === 'possibilities' ? (
                      <OverviewArtifactHeading intent={metric} />
                    ) : null)}
                </OverviewReportInGridCard.Provider>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  ) : null;
}

const styles = StyleSheet.create({
  analysis: { gap: appSpacing.sm },
  launcher: { minWidth: 0 },
  launcherColumn: { flex: 1 },
  launcherSlot: { width: '100%' },
  launchers: { flexDirection: 'column', gap: appSpacing.md },
  // Match the inter-launcher gap below Daily without changing the heading rhythm.
  launchersAfterDaily: { marginTop: appSpacing.xs },
  launchersRow: { flexDirection: 'row' },
  sectionTitle: appTypography.sectionLarge,
});
