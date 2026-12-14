import { View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { mealFoodStyles } from './mealFoodStyles';

export function MealFoodQuantityActions({
  exact,
  sharing,
  canMeasure,
  saving,
  onPortion,
  onMeasure,
  onShare,
}: {
  exact: boolean;
  sharing: boolean;
  canMeasure: boolean;
  saving: boolean;
  onPortion(): void;
  onMeasure(): void;
  onShare(): void;
}) {
  return (
    <View style={mealFoodStyles.wrap}>
      {!sharing ? (
        <AppButton
          accessibilityState={{ expanded: exact }}
          disabled={saving}
          onPress={onPortion}
          size="compact"
          title={t(
            exact
              ? 'diet.food.finishExactPortion'
              : 'diet.food.editExactPortion',
          )}
          variant="text"
        />
      ) : null}
      {!exact && !sharing && canMeasure ? (
        <AppButton
          disabled={saving}
          onPress={onMeasure}
          size="compact"
          title={t('diet.food.methodMeasured')}
          variant="text"
        />
      ) : null}
      <AppButton
        accessibilityState={{ expanded: sharing }}
        disabled={saving}
        onPress={onShare}
        size="compact"
        title={t('diet.food.share')}
        variant="text"
      />
    </View>
  );
}
