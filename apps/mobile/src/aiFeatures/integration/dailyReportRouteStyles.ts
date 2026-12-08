import { StyleSheet } from 'react-native';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';

export const dailyReportRouteStyles = StyleSheet.create({
  content: { padding: appSpacing.xl, gap: appSpacing.lg },
  heading: { fontSize: appFontSizes.heading, fontWeight: '700' },
});
