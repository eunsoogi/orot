import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { conversationMaterialKind } from '../generatedReports/conversationMaterialKind';
import { recentMaterialTimestampExpression } from '../generatedReports/recentMaterialTimestamp';
import {
  advanceRecentCatalogIndex,
  installRecentCatalogIndex,
  recentCatalogTriggerNames,
  type RecentCatalogIndex,
} from './recentCatalogIndex';

export const recentConversationTable = 'recent_conversation_catalog_v2';
export const recentConversationFill = 'recent_conversation_catalog_fill_v2';
const rank = localQueryTimestampKeyExpression(
  recentMaterialTimestampExpression('a.created_at'),
);
const validClock =
  "julianday(a.created_at) IS NOT NULL AND a.created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'";

/** Never persist the question or result body in catalog metadata. Recompute the
 * exact question/request/completion receipt at writes; live session version,
 * visibility, generation and withdrawal are separately enforced on every read. */
const index: RecentCatalogIndex = {
  table: recentConversationTable,
  fill: recentConversationFill,
  source: 'conversation_artifacts',
  columns:
    'id,created_at,rank,session_id,owner_generation,kind,request_version',
  definition: `id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, rank TEXT NOT NULL,
    session_id TEXT NOT NULL, owner_generation INTEGER NOT NULL, kind TEXT NOT NULL, request_version INTEGER`,
  projection: `SELECT a.id,a.created_at,${rank},a.session_id,s.generation,
    (${conversationMaterialKind()}),
    (SELECT r.session_version FROM conversation_requests r WHERE r.id=a.id)
    FROM conversation_artifacts a JOIN conversation_artifact_sessions s
      ON s.id=a.session_id AND s.hidden=0
    WHERE ${validClock}
      AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id=a.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
      AND (${conversationMaterialKind()}) IS NOT NULL`,
  id: 'a.id',
  // Old generations are left in their own order range, not scanned on every page.
  order: 'owner_generation,rank DESC,id COLLATE BINARY DESC',
  sources: [
    { table: 'conversation_artifacts', id: 'id' },
    { table: 'conversation_requests', id: 'id' },
    // Canonical proof requires request_id and message_id to be the answer ID.
    // Refresh the request identity even on UPDATE/REPLACE with a mismatched message.
    { table: 'conversation_completions', id: 'request_id' },
    { table: 'conversation_invalid_parents', id: 'id' },
    { table: 'conversation_deleted_artifacts', id: 'id' },
    {
      table: 'conversation_artifact_sessions',
      id: 'id',
      target: { column: 'session_id', source: 'a.session_id' },
    },
    {
      table: 'conversation_artifact_removed_sessions',
      id: 'id',
      target: { column: 'session_id', source: 'a.session_id' },
    },
  ],
};

export const recentConversationTriggers = recentCatalogTriggerNames(index);
export async function installRecentConversationIndex(tx: SqlExecutor) {
  await installRecentCatalogIndex(tx, index);
  await tx.execute(`CREATE INDEX IF NOT EXISTS ${recentConversationTable}_session
    ON ${recentConversationTable} (session_id)`);
}
export const advanceRecentConversationIndex = (
  tx: SqlExecutor,
  current: () => boolean,
) => advanceRecentCatalogIndex(tx, index, current);
