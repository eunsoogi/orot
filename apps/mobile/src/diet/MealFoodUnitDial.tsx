import { useLayoutEffect, useRef } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';
import { NativeDietWheel } from './NativeDietWheel';

export type MealFoodDialUnit = 'portion' | 'g' | 'ml';
type Props = {
  readonly options: readonly {
    readonly value: MealFoodDialUnit;
    readonly label: string;
  }[];
  readonly value: MealFoodDialUnit;
  readonly disabled?: boolean;
  readonly onChange: (value: MealFoodDialUnit) => void;
};

function InlineWheel({
  options,
  index,
  height,
  width,
  onChange,
}: {
  options: Props['options'];
  index: number;
  height: number;
  width: number;
  onChange: (value: MealFoodDialUnit) => void;
}) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  if (!NativeDietWheel) return null;
  return (
    <View style={[styles.viewport, { height, width }]}>
      <NativeDietWheel
        inlineDisplay
        labels={options.map(option => option.label)}
        initialIndex={index}
        wheelLabel={t('diet.food.amountUnitAccessibility')}
        style={StyleSheet.absoluteFill}
        testID="diet-food-unit-wheel"
        onChangeSelection={({ nativeEvent: { index: next } }) => {
          if (!active.current || !Number.isInteger(next) || next === index)
            return;
          const option = options[next];
          if (option) onChange(option.value);
        }}
      />
    </View>
  );
}

/** The iOS wheel is the suffix, not a second screen. UIKit owns its gestures
 * and adjustable accessibility; the fallback exposes the same choices. */
export function MealFoodUnitDial({
  options,
  value,
  disabled = false,
  onChange,
}: Props) {
  const { fontScale } = useWindowDimensions();
  const index = options.findIndex(option => option.value === value);
  const label = options[index]?.label;
  if (!label) return null;
  const ready = !disabled && options.length > 1;
  const cue = ready ? (
    <AppSymbol
      name="chevron.up.chevron.down"
      size={10}
      color={appColors.secondary}
    />
  ) : null;
  if (ready && NativeDietWheel) {
    const height = Math.max(44, Math.ceil(fontScale * 26));
    const width = Math.max(
      44,
      Math.ceil(
        Math.max(...options.map(option => Array.from(option.label).length)) *
          13 *
          fontScale +
          12,
      ),
    );
    return (
      <View style={styles.suffix} testID="diet-food-unit-dial">
        <InlineWheel
          key={JSON.stringify(options)}
          options={options}
          index={index}
          height={height}
          width={width}
          onChange={onChange}
        />
        <View pointerEvents="none">{cue}</View>
      </View>
    );
  }
  const choose = (next: number) => {
    const option = ready && options[next];
    if (option && option.value !== value) onChange(option.value);
  };
  return (
    <Pressable
      accessibilityRole="adjustable"
      accessibilityLabel={t('diet.food.amountUnitAccessibility')}
      accessibilityValue={{ text: label }}
      accessibilityState={{ disabled: !ready }}
      accessibilityActions={
        ready ? [{ name: 'increment' }, { name: 'decrement' }] : []
      }
      disabled={!ready}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'increment') choose(index + 1);
        if (nativeEvent.actionName === 'decrement') choose(index - 1);
      }}
      onPress={() => choose((index + 1) % options.length)}
      style={styles.suffix}
      testID="diet-food-unit-dial"
    >
      <AppText style={styles.unit}>{label}</AppText>
      {cue}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  suffix: {
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: appSpacing.xs,
  },
  viewport: { overflow: 'hidden' },
  unit: { ...appTypography.subhead, color: appColors.secondary },
});
