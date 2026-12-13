import { StyleSheet } from 'react-native';
import { t } from '../i18n';
import { GlassIconButton } from '../layout/GlassIconButton';

export const mealReviewEditTarget = 44;

/** Let UIKit shrink the material/glyph without shrinking the accessible action. */
export function MealReviewEditButton({
  action,
  testID,
  onPress,
  disabled,
}: {
  readonly action: 'merge' | 'split';
  readonly testID: string;
  readonly onPress: () => void;
  readonly disabled: boolean;
}) {
  return (
    <GlassIconButton
      symbolName={action === 'merge' ? 'plus' : 'minus'}
      visualScale={0.5}
      style={styles.button}
      accessibilityLabel={t(
        action === 'merge' ? 'diet.review.merge' : 'diet.review.split',
      )}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  button: {
    width: mealReviewEditTarget,
    height: mealReviewEditTarget,
    alignSelf: 'center',
  },
});
