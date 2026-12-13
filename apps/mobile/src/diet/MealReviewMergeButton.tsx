import { StyleSheet } from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';

export function MealReviewMergeButton({
  index,
  onPress,
  disabled,
}: {
  readonly index: number;
  readonly onPress: () => void;
  readonly disabled: boolean;
}) {
  return (
    <GlassIconButton
      symbolName="plus"
      style={styles.button}
      accessibilityLabel={t('diet.review.merge')}
      disabled={disabled}
      testID={`diet-review-merge-${index}`}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignSelf: 'center' },
});
