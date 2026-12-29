import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { usePersonalSourceHeading } from './PersonalSourceHeading';
import { usePersonalSourceMeasuredInline } from './PersonalSourceModalMeasurement';

export function PersonalSourceSheetStatus({
  unavailable,
  onLayout,
  ownsModalStatus = false,
}: {
  readonly unavailable: boolean;
  readonly onLayout?: () => void;
  readonly ownsModalStatus?: boolean;
}) {
  const measure = usePersonalSourceMeasuredInline(ownsModalStatus);
  const heading = usePersonalSourceHeading(ownsModalStatus);
  return (
    <>
      {heading}
      <View
        testID={onLayout ? 'ai-feature-source-detail' : undefined}
        ref={measure?.ref}
        onLayout={
          measure
            ? () => {
                measure.layout();
                onLayout?.();
              }
            : onLayout
        }
        style={styles.status}
      >
        {!unavailable ? (
          <ActivityIndicator accessible accessibilityRole="progressbar" />
        ) : null}
        <AppText
          accessibilityRole={unavailable ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          style={styles.message}
          testID={
            unavailable
              ? 'ai-feature-source-unavailable'
              : 'ai-feature-source-loading'
          }
        >
          {t(
            unavailable
              ? 'aiFeatures.source.unavailable'
              : 'aiFeatures.source.loading',
          )}
        </AppText>
      </View>
    </>
  );
}
const styles = StyleSheet.create({
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.compact,
  },
  message: { flexShrink: 1, color: appColors.secondary },
});
