import { STORAGE_TABLES, type SqlExecutor } from '@orot/storage';
import { scopedIndependentRagIndexTables } from '../../storage/scopedRagIndexRules';
import type { ScopedMutationRule } from '../../storage/scopedRecordMutationWitness';
import {
  scopedStockAdditionalMutationRules,
  scopedIndependentConversationMetadataTables,
} from './scopedStockAdditionalMutationRules';

/** The actual selected Pattern reads only raw health observations and meal
 * times, not these other record families, derived days or UI/tool lineage.
 * Relevant marker/source writes keep their own exact rules; unknown side
 * effects are still refused by the shared native accounting. */
const independentPatternTables = [
  ...Object.values(STORAGE_TABLES).map(value => value.table),
  'meal_entries',
  'meal_photos',
  'legacy_symptom_deleted',
  'typed_deletion_write_context',
  'health_quantity_days',
  'health_quantity_day_totals',
  'health_quantity_day_heart',
  ...scopedIndependentConversationMetadataTables,
  ...scopedIndependentRagIndexTables,
];
export function scopedPatternStockAdditionalRules(
  tx: SqlExecutor,
  rules: readonly ScopedMutationRule[],
) {
  return scopedStockAdditionalMutationRules(
    tx,
    rules,
    independentPatternTables,
    true,
  );
}
