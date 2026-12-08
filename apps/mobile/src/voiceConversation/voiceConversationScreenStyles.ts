import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Shared visual spacing and button styles for the voice call surface. */
export const voiceConversationScreenStyles = StyleSheet.create({
  content: { flexGrow: 1, padding: appSpacing.xxl, gap: appSpacing.xxl },
  identity: { alignSelf: 'center', maxWidth: '100%' },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: appSpacing.xl,
  },
  status: { color: appColors.text, textAlign: 'center' },
  note: {
    fontSize: appFontSizes.subhead,
    color: appColors.secondary,
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: appSpacing.xl,
  },
  button: {
    minHeight: 76,
    minWidth: 92,
    maxWidth: 160,
    gap: appSpacing.sm,
    borderRadius: appRadii.full,
    padding: appSpacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.surface,
  },
  callAction: {
    minWidth: 100,
    maxWidth: 160,
    alignItems: 'center',
    gap: appSpacing.compact,
  },
  controlDisc: {
    width: 64,
    height: 64,
    borderRadius: appRadii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.surface,
  },
  label: { color: appColors.text, textAlign: 'center' },
  end: { backgroundColor: appColors.dangerAction },
});
