import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

/** Filled groups match account settings; labels stay visible while the secret remains masked. */
export const apiKeyPanelStyles = StyleSheet.create({
  section: { gap: appSpacing.md },
  panel: {
    gap: appSpacing.xl,
    padding: appSpacing.lg,
    borderRadius: appRadii.xl,
    backgroundColor: appColors.surface,
  },
});
