import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { PillTextInput } from '../layout/PillTextInput';
import { MealFoodUnitDial } from './MealFoodUnitDial';
import { portionStyles } from './mealFoodPortionStyles';

type Dial = ComponentProps<typeof MealFoodUnitDial>;

/** Keep the native unit control beside, not inside, the numeric input. */
export function MealFoodAmountField({
  label,
  value,
  amountDisabled,
  onChangeText,
  unit,
  unitOptions,
  unitDisabled,
  onUnitChange,
  testIDPrefix = 'diet-food',
}: {
  readonly label: string;
  readonly value: string;
  readonly amountDisabled?: boolean;
  readonly onChangeText: (text: string) => void;
  readonly unit: Dial['value'];
  readonly unitOptions: Dial['options'];
  readonly unitDisabled?: boolean;
  readonly onUnitChange: Dial['onChange'];
  readonly testIDPrefix?: string;
}) {
  return (
    <View
      style={portionStyles.amountLine}
      testID={testIDPrefix + '-amount-bar'}
    >
      <View style={portionStyles.amountInput}>
        <PillTextInput
          accessibilityLabel={label}
          containerTestID={testIDPrefix + '-amount-pill'}
          editable={!amountDisabled}
          inputTypography={portionStyles.amountValue}
          keyboardType="decimal-pad"
          maxLength={12}
          onChangeText={onChangeText}
          tone="background"
          value={value}
        />
      </View>
      <MealFoodUnitDial
        disabled={unitDisabled}
        value={unit}
        options={unitOptions}
        onChange={onUnitChange}
        testID={testIDPrefix + '-unit-select'}
      />
    </View>
  );
}
