import type { MealFoodSearchResult } from './mealFoodSearch';

export function sourceDetail(result: MealFoodSearchResult) {
  if (result.kind === 'public') {
    return [
      result.food.manufacturer,
      result.food.sourceName,
      result.food.dataVersion,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const source = result.food.estimatedBy;
  return source ? `${source.recipient} · ${source.model}` : undefined;
}
