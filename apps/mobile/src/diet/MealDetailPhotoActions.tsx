import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';

export function MealDetailPhotoActions({
  adding,
  disabled,
  canAdd,
  canRemove,
  onAdd,
  onRemove,
}: {
  adding: boolean;
  disabled: boolean;
  canAdd: boolean;
  canRemove: boolean;
  onAdd(): void;
  onRemove(): void;
}) {
  return (
    <View pointerEvents="box-none" style={styles.controls}>
      <PhotoAction
        label={t('diet.detail.addPhoto')}
        busy={adding}
        disabled={adding || disabled || !canAdd}
        onPress={onAdd}
        testID="diet-meal-add-photo"
        symbol="plus"
      />
      <PhotoAction
        label={t('diet.detail.removePhoto')}
        disabled={adding || disabled || !canRemove}
        onPress={onRemove}
        testID="diet-meal-remove-photo"
        symbol="minus"
      />
    </View>
  );
}

function PhotoAction({
  label,
  busy,
  disabled,
  onPress,
  testID,
  symbol,
}: {
  label: string;
  busy?: boolean;
  disabled: boolean;
  onPress(): void;
  testID: string;
  symbol: 'plus' | 'minus';
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.target}
      testID={testID}
    >
      <View
        style={[styles.icon, disabled && styles.disabled]}
        pointerEvents="none"
        testID={`${testID}-glyph`}
      >
        <AppSymbol name={symbol} size={16} color={appColors.text} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  controls: {
    position: 'absolute',
    top: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.micro,
  },
  target: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    width: 28,
    height: 28,
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.55 },
});
