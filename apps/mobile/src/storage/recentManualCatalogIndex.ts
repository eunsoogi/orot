import {
  localConversationMemoryIdPrefix,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { recentMaterialTimestampExpression } from '../generatedReports/recentMaterialTimestamp';
import {
  advanceRecentCatalogIndex,
  installRecentCatalogIndex,
  recentCatalogTriggerNames,
  type RecentCatalogIndex,
} from './recentCatalogIndex';

export const recentManualTable = 'recent_manual_catalog_v1';
export const recentManualFill = 'recent_manual_catalog_fill_v1';
const table = 'manual_history_entries';
const rank = localQueryTimestampKeyExpression(
  recentMaterialTimestampExpression('m.recorded_at'),
);

/** The projection stores only current qualifying note identities and clocks.
 * A successor retires its parent in the same write; deleting/reassigning
 * that successor recomputes both affected predecessors, not the entire list. */
const index: RecentCatalogIndex = {
  table: recentManualTable,
  fill: recentManualFill,
  source: table,
  columns: 'id,created_at,rank',
  definition:
    'id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, rank TEXT NOT NULL',
  projection: `SELECT m.id,m.recorded_at,${rank} FROM ${table} m
    WHERE julianday(m.recorded_at) IS NOT NULL
      AND m.recorded_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'
      AND m.entry_kind='note'
      AND substr(m.id,1,${localConversationMemoryIdPrefix.length})='${localConversationMemoryIdPrefix}'
      AND NOT EXISTS (SELECT 1 FROM ${table} s WHERE s.supersedes_id=m.id)`,
  id: 'm.id',
  sources: [
    { table, id: 'id' },
    { table, id: 'supersedes_id', triggerKey: 'predecessor' },
  ],
};

export const recentManualTriggers = recentCatalogTriggerNames(index);
export const installRecentManualIndex = (tx: SqlExecutor) =>
  installRecentCatalogIndex(tx, index);
export const advanceRecentManualIndex = (
  tx: SqlExecutor,
  current: () => boolean,
) => advanceRecentCatalogIndex(tx, index, current);
