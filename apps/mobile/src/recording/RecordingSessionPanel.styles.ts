import {
  roundPrimaryActionDiameter,
  roundPrimaryActionStyles,
} from '../layout/roundPrimaryActionStyles';
import { StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Session status stays separate from consent guidance while preserving the current microphone and Glass controls. */
export const recordingSessionStyles = StyleSheet.create({
  panel: { gap: appSpacing.lg },
  compactSession: { gap: appSpacing.xs, paddingTop: 0, paddingBottom: 0 },
  compactDuration: {
    fontSize: appFontSizes.screenTitle,
    lineHeight: appLineHeights.screenTitle,
  },
  compactMicrophone: { width: 88, height: 88 },
  compactMicrophoneInner: { width: 76, height: 76 },
  compactSecondaryAction: { width: 48, height: 48 },
  session: {
    alignItems: 'center',
    gap: appSpacing.lg,
    paddingTop: appSpacing.xxl,
    paddingBottom: appSpacing.md,
  },
  microphone: {
    ...roundPrimaryActionStyles.outer,
    width: roundPrimaryActionDiameter,
    height: roundPrimaryActionDiameter,
    borderRadius: roundPrimaryActionDiameter / 2,
    padding: appSpacing.compact,
  },
  microphoneInner: {
    ...roundPrimaryActionStyles.inner,
    width: 140,
    height: 140,
    borderRadius: appRadii.full,
  },
  secondaryAction: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'absolute',
    right: 0,
    width: 64,
    height: 64,
    borderRadius: appRadii.full,
    overflow: 'hidden',
  },
  status: {
    fontSize: appFontSizes.title3,
    fontWeight: '600',
    color: appColors.secondary,
    textAlign: 'center',
  },
  duration: {
    alignSelf: 'stretch',
    // eslint-disable-next-line orot-design/no-raw-font-size -- the large recording timer stays at 52pt, above the display scale.
    fontSize: 52,
    // eslint-disable-next-line orot-design/no-raw-font-size -- 68pt line height pairs with the 52pt recording timer.
    lineHeight: 68,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: appColors.text,
    textAlign: 'center',
  },
  actions: {
    alignItems: 'center',
    width: '100%',
    justifyContent: 'center',
    flexDirection: 'row',
  },
});
