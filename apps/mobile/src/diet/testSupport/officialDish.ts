import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
export function officialDish(
  name: string,
  basis: string,
  serving: string,
  kcal: number,
  overrides: Readonly<Record<string, unknown>> = {},
) {
  return nutritionReferenceFoodFromRow(
    {
      code: 'synthetic-' + name,
      name,
      kind: 0,
      tier: 0,
      serving_reference: serving,
      nutrient_basis: basis,
      energy_kcal: kcal * 100,
      fat_g: 0,
      ...overrides,
    },
    'kr-food-2099-01-01',
  );
}
