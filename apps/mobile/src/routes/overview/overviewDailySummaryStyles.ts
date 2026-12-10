import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';

// Reserve three readable lines' worth of body without imposing a maximum.
const dailySummaryBodyMinHeight = 76;
export const overviewDailySummaryStyles = StyleSheet.create({
  card: { padding: appSpacing.lg, backgroundColor: appColors.primarySoft },
  body: { minHeight: dailySummaryBodyMinHeight },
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
  takeawayTitle: appTypography.bodyStrong,
  healthSettingsLink: {
    alignSelf: 'flex-start',
    paddingHorizontal: appSpacing.none,
  },
  footer: { alignItems: 'flex-end' },
});
