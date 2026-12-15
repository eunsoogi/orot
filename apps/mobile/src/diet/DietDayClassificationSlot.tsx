import { useRef } from 'react';
import { View } from 'react-native';
import { DayClassification } from './DayClassification';
import type { DietRouteActions } from './dietRouteActions';

/** Retiring the action on cover must not shrink the current scroll footprint. */
export function DietDayClassificationSlot({
  day,
  actions,
  active,
  disabled,
  measureCurrent,
}: {
  readonly day: string;
  readonly actions: DietRouteActions;
  readonly active: boolean;
  readonly disabled: boolean;
  readonly measureCurrent: () => boolean;
}) {
  const height = useRef(0);
  if (!active)
    return height.current > 0 ? (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={{ height: height.current }}
        testID="diet-day-classification-placeholder"
      />
    ) : null;
  return (
    <View
      collapsable={false}
      onLayout={({ nativeEvent: { layout } }) => {
        if (measureCurrent() && layout.height > 0)
          height.current = layout.height;
      }}
      testID="diet-day-classification-slot"
    >
      <DayClassification actions={actions} day={day} disabled={disabled} />
    </View>
  );
}
