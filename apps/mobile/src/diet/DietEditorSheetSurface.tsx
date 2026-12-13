import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

type Props = {
  readonly title: string;
  readonly onCancel: () => void;
  readonly cancelTestID: string;
  readonly cancelDisabled?: boolean;
  readonly hideHeader?: boolean;
  readonly maxWidth?: number;
  readonly testID?: string;
  readonly trailingAction?: ReactNode;
  readonly children: ReactNode;
};

/** Use a single sheet background and a bounded action header inside the modal. */
export function DietEditorSheetSurface({
  title,
  onCancel,
  cancelTestID,
  cancelDisabled,
  hideHeader,
  maxWidth = 560,
  testID,
  trailingAction,
  children,
}: Props) {
  const { width, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  // A sheet can be substantially narrower than the window on unfolded devices.
  const laneWidth = Math.min(width, maxWidth, measuredWidth ?? width);
  const stacked = laneWidth < 380 || fontScale >= 1.5;
  const heading = (
    <AppText
      accessibilityRole="header"
      style={[styles.title, !stacked && styles.titleInline]}
    >
      {title}
    </AppText>
  );
  const cancel = (
    <AppButton
      disabled={cancelDisabled}
      onPress={onCancel}
      size="compact"
      testID={cancelTestID}
      title={t('diet.cancel')}
      variant="cancel"
    />
  );
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.surface} testID={testID}>
        <View
          onLayout={({ nativeEvent }) =>
            setMeasuredWidth(nativeEvent.layout.width)
          }
          style={[styles.lane, { maxWidth }]}
        >
          {!hideHeader && (
            <View style={styles.header}>
              {stacked && heading}
              <View style={styles.actions}>
                {cancel}
                {!stacked && heading}
                {trailingAction ?? (!stacked && <View style={styles.spacer} />)}
              </View>
            </View>
          )}
          {children}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  surface: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  lane: {
    alignSelf: 'center',
    flex: 1,
    width: '100%',
  },
  header: {
    gap: appSpacing.xs,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.xs,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: appSpacing.xs,
  },
  title: {
    color: appColors.text,
    flexShrink: 1,
    fontSize: appFontSizes.headline,
    fontWeight: '700',
    textAlign: 'center',
  },
  titleInline: { flex: 1 },
  spacer: { width: 60 },
});
