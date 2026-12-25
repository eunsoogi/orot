import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Layout shared by saved factual summaries and saved disease reviews. */
export const styles = StyleSheet.create({
  panel: { gap: appSpacing.md },
  results: { gap: appSpacing.md },
  // Filled surfaces, not decorative outlines, preserve the card/canvas hierarchy.
  card: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.control,
    borderWidth: 0,
    gap: appSpacing.sm,
    padding: appSpacing.lg,
  },
  title: { fontSize: appFontSizes.headline, fontWeight: '700' },
  label: { fontWeight: '700', marginTop: appSpacing.xs },
});
