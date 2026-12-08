import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Shared layout for factual summaries and separately selected disease reviews. */
export const styles = StyleSheet.create({
  container: { gap: appSpacing.md, padding: appSpacing.xl },
  panel: { gap: appSpacing.md },
  heading: { fontSize: appFontSizes.title1, fontWeight: '700' },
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
  draft: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    borderWidth: 0,
    gap: appSpacing.sm,
    padding: appSpacing.cozy,
  },
  title: { fontSize: appFontSizes.headline, fontWeight: '700' },
  label: { fontWeight: '700', marginTop: appSpacing.xs },
  error: { color: appColors.danger },
  section: { gap: appSpacing.xs },
});
