import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';

export interface ClassificationCaptionCopy {
  readonly title: string;
  readonly supporting: string;
  readonly privacy: string;
  readonly warning: string;
}

/** One typography stack, used for measured fallback admission and for display.
 * The invisible native measuring twin is never announced or interactive. */
export function ClassificationConfirmationCaption({
  copy,
  measuring = false,
  onLayout,
}: {
  readonly copy: ClassificationCaptionCopy;
  readonly measuring?: boolean;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
}) {
  return (
    <View
      testID={
        measuring
          ? 'classification-caption-measurement'
          : 'classification-confirmation-caption'
      }
      accessibilityElementsHidden={measuring}
      importantForAccessibility={measuring ? 'no-hide-descendants' : 'auto'}
      pointerEvents={measuring ? 'none' : 'auto'}
      style={[styles.stack, measuring && styles.measure]}
      onLayout={onLayout}
    >
      <AppText accessibilityRole="header" style={styles.title}>
        {copy.title}
      </AppText>
      <AppText style={styles.supporting}>{copy.supporting}</AppText>
      <AppText
        testID={measuring ? undefined : 'classification-confirmation-privacy'}
        style={styles.privacy}
      >
        {copy.privacy}
      </AppText>
      {copy.warning ? (
        <AppText accessibilityRole="alert" style={styles.warning}>
          {copy.warning}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    width: '100%',
    maxWidth: 400,
    alignSelf: 'center',
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.sm,
    paddingTop: appSpacing.sm,
  },
  measure: { position: 'absolute', opacity: 0, top: 0 },
  title: {
    textAlign: 'center',
    fontSize: appFontSizes.title1,
    lineHeight: appLineHeights.title1,
    fontWeight: '700',
  },
  supporting: {
    textAlign: 'center',
    fontSize: appFontSizes.body,
    lineHeight: appLineHeights.callout,
    color: appColors.primaryText,
  },
  privacy: {
    textAlign: 'center',
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.footnote,
    color: appColors.secondary,
    marginTop: appSpacing.xs,
  },
  warning: {
    textAlign: 'center',
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    color: appColors.danger,
  },
});
