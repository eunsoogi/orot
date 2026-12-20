import { printedRetailTitleKey } from '../diet/mealMenuCatalogPrintedNutrition';
import { wholeMealLexicalAlias } from '../diet/mealProductLexicalSpelling';
import { exactManualNutritionIdentityBucket } from './manualNutritionReferenceCandidates';
import {
  nutritionReferenceFoodFromRow,
  type NutritionReferenceExecutor,
  type NutritionReferenceFood,
} from './nutritionReferenceSearch';

/** Supplement only the bundled public exact index. Its folded key also finds
 * marked or bracketed products; admit only rows whose complete title actually
 * witnesses the unchanged qualifiers and the declared spelling. */
export async function readManualNutritionLexicalAlias(
  executor: NutritionReferenceExecutor,
  dataVersion: string,
  title: string,
  signal?: AbortSignal,
): Promise<readonly NutritionReferenceFood[]> {
  if (signal?.aborted) return [];
  const alias = wholeMealLexicalAlias(title);
  if (!alias) return [];
  const plan = exactManualNutritionIdentityBucket(alias);
  if (!plan) return [];
  try {
    const { rows } = await executor.execute(plan.sql, plan.parameters);
    if (signal?.aborted) return [];
    const key = printedRetailTitleKey(alias);
    return rows
      .map(row => nutritionReferenceFoodFromRow(row, dataVersion))
      .filter(food => printedRetailTitleKey(food.name) === key);
  } catch {
    // An optional exact probe cannot erase the ordinary public candidates.
    return [];
  }
}
