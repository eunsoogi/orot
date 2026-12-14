import { StyleSheet } from 'react-native';
import { appSpacing } from '../layout/appSpacing';

export const portionStyles = StyleSheet.create({
  surface: { flex: 1, minHeight: 0 },
  scroll: { flex: 1 },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    padding: appSpacing.lg,
    gap: appSpacing.lg,
  },
  group: { gap: appSpacing.sm },
  quietFields: { gap: appSpacing.xs },
  fieldPair: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.sm },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: appSpacing.xs },
});
