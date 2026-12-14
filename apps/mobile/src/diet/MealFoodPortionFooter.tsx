import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { mealFoodStyles } from './mealFoodStyles';

export function MealFoodPortionFooter({
  personal,
  energy,
  spoken,
  invalid,
  saving,
  onSave,
}: {
  personal: string;
  energy: string;
  spoken: string;
  invalid: boolean;
  saving: boolean;
  onSave(): void;
}) {
  return (
    <View style={styles.footer} testID="diet-food-portion-action">
      <View
        accessible
        accessibilityLabel={spoken}
        accessibilityLiveRegion="polite"
        style={styles.summary}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={mealFoodStyles.secondary}>
            {t('diet.food.amountToSave')}
          </Text>
          <Text style={appTypography.title3} testID="diet-food-personal-amount">
            {personal}
          </Text>
        </View>
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={appTypography.body}
        >
          {energy}
        </Text>
      </View>
      {invalid ? (
        <Text accessibilityRole="alert" style={mealFoodStyles.error}>
          {t('diet.food.portionInvalid')}
        </Text>
      ) : null}
      <AppButton busy={saving} onPress={onSave} title={t('diet.food.save')} />
    </View>
  );
}

const styles = StyleSheet.create({
  footer: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 560,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
    gap: appSpacing.sm,
  },
  summary: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.card,
    alignItems: 'baseline',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.md,
    justifyContent: 'space-between',
    padding: appSpacing.md,
  },
});
