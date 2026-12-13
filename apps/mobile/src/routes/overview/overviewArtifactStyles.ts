import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appRadii } from '../../layout/appRadii';

/** The grid owns outer padding; all report interiors align captions and actions. */
export const overviewArtifactStyles = StyleSheet.create({
  contained: { gap: appSpacing.md, minWidth: 0 },
  widget: {
    backgroundColor: appColors.overviewWidgetSurface,
    borderColor: appColors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: appRadii.card,
    padding: appSpacing.lg,
    gap: appSpacing.md,
    minWidth: 0,
  },
  // The standalone report surface keeps its fill and geometry without a static ring.
  borderlessAnalysis: { borderWidth: 0 },
  // A status card has its own fill. Unlike a saved body it needs an inset.
  recoveryPanel: {
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
    gap: appSpacing.xs,
  },
  initialAnalysisPanel: {
    alignSelf: 'stretch',
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.card,
    padding: appSpacing.lg,
    gap: appSpacing.md,
    minWidth: 0,
  },
  body: { minWidth: 0, gap: appSpacing.compact },
  caption: { color: appColors.secondary },
});
