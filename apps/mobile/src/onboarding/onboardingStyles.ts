import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

/** Shared first-run geometry: one centered column, as in the assistant step. */
export const onboardingStyles = StyleSheet.create({
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    padding: appSpacing.xxl,
    gap: appSpacing.lg,
  },
  title: {
    ...appTypography.heading,
    color: appColors.text,
    textAlign: 'center',
    marginTop: appSpacing.xxl,
  },
  titleAfterSteps: { marginTop: appSpacing.none },
  body: {
    ...appTypography.body,
    color: appColors.text,
    textAlign: 'center',
  },
  secondaryBody: {
    ...appTypography.body,
    color: appColors.secondary,
    textAlign: 'center',
  },
  note: {
    ...appTypography.subhead,
    color: appColors.secondary,
    textAlign: 'center',
  },
  footnote: { ...appTypography.footnote, color: appColors.secondary },
  mark: { alignItems: 'center' },
});
