import { StyleSheet } from 'react-native';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';

export function MealMenuOptions({
  expanded,
  disabled,
  onPress,
}: {
  expanded: boolean;
  disabled: boolean;
  onPress(): void;
}) {
  return (
    <AppButton
      accessibilityState={{ expanded }}
      disabled={disabled}
      onPress={onPress}
      title={t('diet.detail.menuMore')}
      size="compact"
      variant="text"
      testID="diet-meal-menu-more"
      style={styles.button}
    />
  );
}

const styles = StyleSheet.create({ button: { alignSelf: 'flex-start' } });
