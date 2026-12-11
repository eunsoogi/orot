import { useContext } from 'react';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';
import { useNavigationContentFrame } from '../../navigation/navigationContentFrame';
import { overviewArtifactStyles } from './overviewArtifactStyles';
import { resolveOverviewMetricGridLayout } from './overviewMetricLayout';
import { OverviewReportInGridCard } from './OverviewReportGridCard';

// Approved iPhone panel: 368 × 724px, or 184 points across a 362-point lane.
// These are floors so wrapped copy and large text can expand without clipping.
const compactDailySummaryMinHeight = 184;
// Approved Duo panel: 334 × 1242px, or about 222 points at the measured width.
const wideDailySummaryMinHeight = 222;
export const overviewDailySummaryStyles = StyleSheet.create({
  card: {
    minHeight: compactDailySummaryMinHeight,
    padding: appSpacing.lg,
    backgroundColor: appColors.primarySoft,
    borderWidth: 0,
  },
  wideCard: { minHeight: wideDailySummaryMinHeight },
  body: { flexGrow: 1 },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: appSpacing.sm,
  },
  // Give the badge row real width before it measures the two labels. An
  // auto-sized nested wrapping heading can measure as only the title's width.
  headingTitle: { flexBasis: '50%', flexGrow: 1, flexShrink: 1, minWidth: 0 },
  takeawayTitle: { ...appTypography.bodyStrong, color: appColors.primaryText },
  healthSettingsLink: {
    alignSelf: 'flex-start',
    paddingHorizontal: appSpacing.none,
  },
  footer: { alignItems: 'stretch' },
});

/** Use the content lane rather than full device width, which can include a rail
 * or a second window. Height stays stable across report states in this lane. */
export function useOverviewDailyCardStyle() {
  const contained = useContext(OverviewReportInGridCard);
  const width = useNavigationContentFrame()?.availableContentFrame.width ?? 0;
  const wide = resolveOverviewMetricGridLayout(width, 2, 1).columns === 2;
  return [
    contained
      ? overviewArtifactStyles.contained
      : overviewArtifactStyles.widget,
    overviewDailySummaryStyles.card,
    wide && overviewDailySummaryStyles.wideCard,
  ];
}
