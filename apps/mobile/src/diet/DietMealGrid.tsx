import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { packTwoColumnTiles } from '../layout/packTwoColumnTiles';
import { useMeasuredTileHeights } from '../layout/useMeasuredTileHeights';
import { DietMealCardPlacementContext } from './dietMealCardPlacement';
import { dietMealGridCellStyle } from './mealCardStyles';
import { useDietMealGridPlan } from './useDietMealGridPlan';

const gap = appSpacing.lg;

/** Reflows the same keyed cards in reading order, within one usable body region.
 * Two columns pack upward once every card is measured. Cards stay under one
 * parent in that order, so a new placement never remounts or reorders them. */
export function DietMealGrid({ children }: { children: ReactElement[] }) {
  const { setMeasuredWidth, columns, width, leadingInset, cardWidth } =
    useDietMealGridPlan();
  const { heightOf, record } = useMeasuredTileHeights(cardWidth);
  const cards = children.map((card, index) => ({
    card,
    key: card.key ?? String(index),
  }));
  const heights = cards.map(({ key }) => heightOf(key));
  const packed =
    columns === 2 &&
    cardWidth !== undefined &&
    heights.every((height): height is number => height !== undefined)
      ? packTwoColumnTiles(heights, cardWidth, gap, gap)
      : undefined;

  return (
    <View
      onLayout={({ nativeEvent }) => setMeasuredWidth(nativeEvent.layout.width)}
      testID="diet-meals"
    >
      <View
        style={[
          styles.grid,
          width !== undefined && { width, marginLeft: leadingInset },
          packed && { height: packed.height },
        ]}
        testID="diet-meals-grid"
      >
        {cards.map(({ card, key }, index) => {
          const placement = packed?.positions[index];
          return (
            <View
              key={key}
              onLayout={({ nativeEvent }) => record(key, nativeEvent.layout)}
              style={[
                styles.card,
                cardWidth !== undefined && { width: cardWidth },
                placement && styles.placed,
                // Logical start keeps the first column leading in RTL.
                placement && { start: placement.x, top: placement.y },
              ]}
              testID="diet-meal-grid-cell"
            >
              <DietMealCardPlacementContext.Provider
                value={placement ? `${placement.x}/${placement.y}` : 'flow'}
              >
                {card}
              </DietMealCardPlacementContext.Provider>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // A stretched cell would report its row's height instead of its card's.
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap,
  },
  card: dietMealGridCellStyle,
  placed: { position: 'absolute' },
});
