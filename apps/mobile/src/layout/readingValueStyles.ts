import { StyleSheet } from 'react-native';
import { appColors } from './appColors';
import { appFontSizes } from './appTypography';

/** The one definition of a headline reading: the value of an Overview widget
 * and the calories of a meal or day. Change it here so that both follow. */
export const readingValueStyles = StyleSheet.create({
  number: {
    color: appColors.text,
    fontSize: appFontSizes.display,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  unit: {
    color: appColors.secondary,
    fontSize: appFontSizes.title1,
    fontWeight: '400',
  },
});
