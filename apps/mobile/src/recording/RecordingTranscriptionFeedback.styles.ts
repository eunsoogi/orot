import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

export const recordingTranscriptionFeedbackStyles = StyleSheet.create({
  container: {
    alignItems: 'flex-start',
    borderRadius: appRadii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
    gap: appSpacing.compact,
    padding: appSpacing.md,
  },
  error: { color: appColors.danger },
});
