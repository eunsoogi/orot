import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appTypography } from '../../layout/appTypography';

// Enclose a typical populated report, including the heading and source action.
// This is a minimum, so wrapped copy and large text can expand without clipping.
const dailySummaryMinHeight = 296;
export const overviewDailySummaryStyles = StyleSheet.create({
  card: {
    minHeight: dailySummaryMinHeight,
    padding: appSpacing.lg,
    backgroundColor: appColors.primarySoft,
  },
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
  takeawayTitle: appTypography.bodyStrong,
  healthSettingsLink: {
    alignSelf: 'flex-start',
    paddingHorizontal: appSpacing.none,
  },
  footer: { alignItems: 'flex-end' },
});
