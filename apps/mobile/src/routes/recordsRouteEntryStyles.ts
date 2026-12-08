import { StyleSheet } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

export const styles = StyleSheet.create({
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: appSpacing.md,
  },
  title: { flexShrink: 1 },
  sections: { gap: appSpacing.xxl, minWidth: 0 },
  section: { gap: appSpacing.sm, minWidth: 0 },
  sectionTitle: { fontSize: appFontSizes.title1, fontWeight: '700' },
  importRow: { flexDirection: 'row', gap: appSpacing.sm },
  importStack: { flexDirection: 'column' },
});
