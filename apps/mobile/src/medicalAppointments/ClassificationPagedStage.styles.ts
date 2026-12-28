import { StyleSheet } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export const styles = StyleSheet.create({
  fill: { flex: 1, width: '100%', minHeight: 0 },
  group: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  reader: { flex: 1, justifyContent: 'center' },
  viewport: { overflow: 'hidden' },
  readerScrollContent: { width: '100%' },
  text: {
    fontSize: appFontSizes.title3,
    lineHeight: appLineHeights.title2,
    textAlign: 'center',
  },
  measurement: { position: 'absolute', top: 0, left: 0, right: 0, opacity: 0 },
  footer: { gap: appSpacing.sm },
});
