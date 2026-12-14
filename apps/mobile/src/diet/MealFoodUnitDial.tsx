import { useLayoutEffect, useRef, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type AccessibilityActionEvent,
} from 'react-native';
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
  label,
  cue,
  onChange,
}: {
  options: Props['options'];
  index: number;
  height: number;
  width: number;
  label: string;
  cue: ReactNode;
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
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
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
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={styles.selectedUnit}
        testID="diet-food-unit-selected-label"
      >
        <AppText style={[styles.unit, styles.selectedText]}>{label}</AppText>
        {cue}
      </View>
    </View>
  );
}

/** UIKit owns inline tap and swipe. The controlled value remains visible outside
 * its clipped rows, and one adjustable element exposes the current value. */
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
  const choose = (next: number) => {
    const option = ready && options[next];
    if (option && option.value !== value) onChange(option.value);
  };
  const adjustable = {
    accessibilityLabel: t('diet.food.amountUnitAccessibility'),
    accessibilityRole: 'adjustable' as const,
    accessibilityValue: { text: label },
    accessibilityState: { disabled: !ready },
    accessibilityActions: ready
      ? [{ name: 'increment' }, { name: 'decrement' }]
      : [],
    onAccessibilityAction: ({ nativeEvent }: AccessibilityActionEvent) => {
      if (nativeEvent.actionName === 'increment') choose(index + 1);
      if (nativeEvent.actionName === 'decrement') choose(index - 1);
    },
  };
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
      <View
        accessible
        {...adjustable}
        style={styles.suffix}
        testID="diet-food-unit-dial"
      >
        <InlineWheel
          key={JSON.stringify(options)}
          options={options}
          index={index}
          height={height}
          width={width + 10 + appSpacing.xs}
          label={label}
          cue={cue}
          onChange={onChange}
        />
      </View>
    );
  }
  return (
    <Pressable
      {...adjustable}
      disabled={!ready}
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
  selectedUnit: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.xs,
  },
  selectedText: { flex: 1, textAlign: 'center' },
  unit: { ...appTypography.subhead, color: appColors.secondary },
});
