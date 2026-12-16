import { useLayoutEffect, useRef, type ComponentRef } from 'react';
import {
  ActionSheetIOS,
  Alert,
  findNodeHandle,
  Platform,
  Pressable,
  StyleSheet,
} from 'react-native';
import { t } from '../i18n';
import { navigationText } from '../i18n/navigation';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

type MealFoodDialUnit = 'portion' | 'g' | 'ml';
type Props = {
  readonly options: readonly {
    readonly value: MealFoodDialUnit;
    readonly label: string;
  }[];
  readonly value: MealFoodDialUnit;
  readonly disabled?: boolean;
  readonly testID?: string;
  readonly onChange: (value: MealFoodDialUnit) => void;
};

/** Selects a display unit explicitly; the portion editor still owns conversion and save. */
export function MealFoodUnitDial({
  options,
  value,
  disabled = false,
  testID = 'diet-food-unit-select',
  onChange,
}: Props) {
  const anchor = useRef<ComponentRef<typeof Pressable>>(null);
  const generation = useRef(0);
  const select = useRef(onChange);
  select.current = onChange;
  const signature = JSON.stringify([value, disabled, options]);
  useLayoutEffect(() => {
    // An already presented native menu cannot change a replaced or disabled field.
    return () => {
      generation.current += 1;
    };
  }, [signature]);
  const label = options.find(option => option.value === value)?.label;
  if (!label) return null;
  const hasChoices = options.length > 1;
  const ready = !disabled && hasChoices;
  const title = t('diet.food.amountUnitAccessibility');
  const open = () => {
    if (!ready) return;
    const token = ++generation.current;
    const labels = options.map(option =>
      option.value === value
        ? `${option.label}${navigationText.menuState.selected}`
        : option.label,
    );
    const settle = (index: number) => {
      if (generation.current !== token) return;
      generation.current += 1;
      const option = options[index];
      if (option && option.value !== value) select.current(option.value);
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title,
          anchor: findNodeHandle(anchor.current) ?? undefined,
          options: [...labels, t('diet.cancel')],
          cancelButtonIndex: labels.length,
        },
        settle,
      );
    } else {
      Alert.alert(title, undefined, [
        ...labels.map((text, index) => ({
          text,
          onPress: () => settle(index),
        })),
        { text: t('diet.cancel'), style: 'cancel', onPress: () => settle(-1) },
      ]);
    }
  };
  return (
    <Pressable
      ref={anchor}
      accessibilityLabel={title}
      accessibilityRole="button"
      accessibilityValue={{ text: label }}
      accessibilityState={{ disabled: !ready }}
      disabled={!ready}
      onPress={open}
      style={[styles.suffix, hasChoices && styles.selector]}
      testID={testID}
    >
      <AppText style={styles.unit}>{label}</AppText>
      {hasChoices ? (
        <AppSymbol
          name="chevron.up.chevron.down"
          size={10}
          color={appColors.secondary}
        />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  suffix: {
    minHeight: 44,
    minWidth: 44,
    borderRadius: appRadii.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: appSpacing.xs,
  },
  selector: {
    paddingHorizontal: appSpacing.sm,
    backgroundColor: appColors.surface,
  },
  unit: { ...appTypography.subhead, color: appColors.secondary },
});
