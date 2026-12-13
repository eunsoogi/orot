import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { dietMealCardMaximumWidth as maximumCardWidth } from './mealCardStyles';
import { useDietMealGridPlan } from './useDietMealGridPlan';

const gap = appSpacing.lg;

/** Reflows the same keyed cards in reading order, within one usable body region. */
export function DietMealGrid({ children }: { children: ReactElement[] }) {
  const { setMeasuredWidth, width, leadingInset, cardWidth } =
    useDietMealGridPlan(children.length);

  return (
    <View
      onLayout={({ nativeEvent }) => setMeasuredWidth(nativeEvent.layout.width)}
      testID="diet-meals"
    >
      <View
        style={[
          styles.grid,
          width !== undefined && { width, marginLeft: leadingInset },
        ]}
        testID="diet-meals-grid"
      >
        {children.map(card => (
          <View
            key={card.key}
            style={[
              styles.card,
              cardWidth !== undefined && { width: cardWidth },
            ]}
            testID="diet-meal-grid-cell"
          >
            {card}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap },
  card: { width: '100%', maxWidth: maximumCardWidth, minWidth: 0 },
});
