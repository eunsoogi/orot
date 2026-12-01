import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';

/** The grid owns outer padding; all report interiors align captions and actions. */
export const overviewArtifactStyles = StyleSheet.create({
  contained: { gap: 12, minWidth: 0 },
  widget: {
    backgroundColor: appColors.overviewWidgetSurface,
    borderColor: appColors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 16,
    gap: 12,
    minWidth: 0,
  },
  body: { minWidth: 0, gap: 10 },
  caption: { color: appColors.secondary },
});
