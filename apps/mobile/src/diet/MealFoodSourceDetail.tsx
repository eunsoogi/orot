import type { MealMenuItem } from '@orot/domain';
import { useEffect, useState } from 'react';
import { AppText as Text } from '../layout/AppText';
import { mealFoodStyles as styles } from './mealFoodStyles';

/** A newer database can never substitute its own origin for a previously saved snapshot. */
export function MealFoodSourceDetail({ item }: { item: MealMenuItem }) {
  const [origin, setOrigin] = useState<string | null>(null);
  const reference = item.foodRef?.kind === 'official_db' ? item.foodRef : null;

  useEffect(() => {
    if (!reference) return;
    let active = true;
    Promise.resolve()
      .then(() => {
        const { openBundledNutritionReference } =
          require('../nutritionReference/openBundledNutritionReference') as typeof import('../nutritionReference/openBundledNutritionReference');
        return openBundledNutritionReference();
      })
      .then(database =>
        database.readOrigin(reference.code, reference.dataVersion),
      )
      .then(
        value => {
          if (active) setOrigin(value);
        },
        () => {
          if (active) setOrigin(null);
        },
      );
    return () => {
      active = false;
    };
  }, [reference]);

  return reference ? (
    <Text style={styles.secondary}>
      {[origin, reference.dataVersion].filter(Boolean).join(' · ')}
    </Text>
  ) : null;
}
