import { STORAGE_TABLES } from '@orot/storage';
import { recordMarkedDeleted } from './typedDeletionMarkers';

/** Every row that can have the ID of a source without a kind. */
const rows = [
  ...Object.entries(STORAGE_TABLES).map(([kind, { table }]) => [kind, table]),
  ['manual_history', 'manual_history_entries'],
  ['meal_record', 'meal_entries'],
]
  .map(
    ([kind, table]) =>
      `SELECT '${kind}' AS kind FROM ${table} WHERE id = NEW.source_id`,
  )
  .join(' UNION ALL ');

/** Condition on a link `s`: the new mark `NEW` says that its source was deleted.
 * Without a kind that is any source of this ID, unless a row of another kind
 * stays. A mark on a memory does not say who deleted it: see the triggers for
 * cited memories. */
export const markedDeleted = `s.record_id = NEW.source_id AND CASE s.record_kind WHEN 'reviewed_memory' THEN 0
    WHEN '' THEN NOT EXISTS (SELECT 1 FROM (${rows}) kept WHERE NOT (${recordMarkedDeleted('NEW.source_id', 'kept.kind')}))
    ELSE (${recordMarkedDeleted('NEW.source_id', 's.record_kind')}) END`;
