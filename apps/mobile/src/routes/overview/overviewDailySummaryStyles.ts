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
  takeawayTitle: appTypography.bodyStrong,
  healthSettingsLink: {
    alignSelf: 'flex-start',
    paddingHorizontal: appSpacing.none,
  },
  footer: { alignItems: 'flex-end' },
});
