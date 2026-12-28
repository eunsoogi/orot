import {
  localQueryTimestampKey,
  type SqlExecutor,
  type SqlResult,
  type SqlValue,
} from '@orot/storage';
import {
  recentSummaryFill,
  recentSummaryTable,
  recentSummaryTriggers,
} from '../storage/recentSummaryCatalogIndex';
import {
  recentConversationFill,
  recentConversationTable,
  recentConversationTriggers,
} from '../storage/recentConversationCatalogIndex';
import {
  recentManualFill,
  recentManualTable,
  recentManualTriggers,
} from '../storage/recentManualCatalogIndex';
import {
  recentVisitFill,
  recentVisitTable,
  recentVisitTriggers,
} from '../storage/recentVisitCatalogIndex';
import { summaryCatalogProjection } from './summaryCatalogProjection';
import { recentMaterialTimestamp } from './recentMaterialTimestamp';
import { compareBinary } from './recentMaterialOrdering';
import type { CatalogCursor } from './catalog';

/** The exact protected caller owns a single transaction for readiness, both
 * sorted prefixes and tap-stamp reads. Missing/incomplete metadata uses stock. */
export function readIndexedRecentSummary(
  tx: SqlExecutor,
  tables: ReadonlySet<unknown>,
  before: CatalogCursor | undefined,
  width: number,
  current: () => boolean,
) {
  return readIndexedRecentFamily(tx, tables, before, width, current, {
    table: recentSummaryTable,
    fill: recentSummaryFill,
    triggers: recentSummaryTriggers,
    prefix: 'summary:',
    projection: summaryCatalogProjection(tables, true, recentSummaryTable),
  });
}

export async function readIndexedRecentConversation(
  tx: SqlExecutor,
  tables: ReadonlySet<unknown>,
  before: CatalogCursor | undefined,
  width: number,
  current: () => boolean,
) {
  const guards = [
    'conversation_artifact_sessions',
    'conversation_artifact_generation',
    'conversation_artifact_removed_sessions',
    'conversation_invalid_parents',
    'conversation_deleted_artifacts',
  ];
  if (!guards.every(table => tables.has(table))) return;
  const projection = `SELECT 'conversation:'||a.id AS key,a.id,'conversation' AS origin,
    a.kind,a.created_at AS createdAt,0 AS unavailable,NULL AS removalVersion,a.rank
    FROM ${recentConversationTable} a
    JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.hidden=0
    JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation AND a.owner_generation=g.generation
    WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id=a.id)
      AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
      AND (a.kind='possibilities' OR (a.kind='health_pattern' AND a.request_version=s.version
        AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=a.session_id)))`;
  return readIndexedRecentFamily(tx, tables, before, width, current, {
    table: recentConversationTable,
    fill: recentConversationFill,
    triggers: recentConversationTriggers,
    prefix: 'conversation:',
    projection,
  });
}

/** Compact notes and appointment winners are metadata only. Exact taps still
 * read the current original row and capture its ordinary removal stamps. */
export function readIndexedRecentNotesAndVisits(
  tx: SqlExecutor,
  tables: ReadonlySet<unknown>,
  before: CatalogCursor | undefined,
  width: number,
  current: () => boolean,
) {
  const read = (
    table: string,
    fill: string,
    triggers: string[],
    origin: string,
    kind: string,
  ) =>
    readIndexedRecentFamily(tx, tables, before, width, current, {
      table,
      fill,
      triggers,
      prefix: origin + ':',
      projection: `SELECT '${origin}:'||id AS key,id,'${origin}' AS origin,
        '${kind}' AS kind,created_at AS createdAt,0 AS unavailable,NULL AS removalVersion,rank
        FROM ${table}`,
    });
  return (async () => {
    const notes = await read(
      recentManualTable,
      recentManualFill,
      recentManualTriggers,
      'memory',
      'saved_memory',
    );
    if (!current()) return {};
    const visits = tables.has('visit_period_policy')
      ? await read(
          recentVisitTable,
          recentVisitFill,
          recentVisitTriggers,
          'visit',
          'visit_questions',
        )
      : undefined;
    return current() ? { notes, visits } : {};
  })();
}

async function readIndexedRecentFamily(
  tx: SqlExecutor,
  tables: ReadonlySet<unknown>,
  before: CatalogCursor | undefined,
  width: number,
  current: () => boolean,
  source: {
    table: string;
    fill: string;
    triggers: string[];
    prefix: string;
    projection: string;
  },
) {
  const { table, fill, triggers, prefix, projection } = source;
  if (!current() || !tables.has(table) || !tables.has(fill)) return;
  const ready = await tx.execute(
    `SELECT ready FROM ${fill} WHERE singleton=1 AND ready=1
      AND (SELECT count(*) FROM sqlite_master WHERE type='trigger'
        AND name IN (SELECT value FROM json_each(?)))=?`,
    [JSON.stringify(triggers), triggers.length],
  );
  if (!ready.rows.length || !current()) return;
  const clock =
    before && localQueryTimestampKey(recentMaterialTimestamp(before.createdAt));
  let predicate = '';
  let args: SqlValue[] = [];
  if (before && clock !== undefined) {
    if (before.key.startsWith(prefix)) {
      predicate = 'AND (rank,id COLLATE BINARY)<(?,?)';
      args = [clock, before.key.slice(prefix.length)];
    } else {
      // On a timestamp tie all summary IDs are before/after a distinct origin
      // as a unit. A generated local ID never crosses its origin namespace.
      predicate =
        compareBinary(before.key, prefix) > 0 ? 'AND rank<=?' : 'AND rank<?';
      args = [clock];
    }
  }
  const result = await tx.execute(
    `SELECT key,id,origin,kind,createdAt,unavailable,removalVersion,rank AS catalogRank
      FROM (${projection}) catalog_prefix
      WHERE unavailable=0 ${predicate}
      ORDER BY rank DESC,id COLLATE BINARY DESC LIMIT ?`,
    [...args, width],
  );
  return current() ? result.rows : undefined;
}

export function mergeOrdinaryRecentRows(
  other: SqlResult['rows'],
  summary: SqlResult['rows'],
  width: number,
) {
  // Both independent prefixes are already bounded; no catalog-wide sort.
  return [...other, ...summary]
    .sort(
      (left, right) =>
        compareBinary(String(right.catalogRank), String(left.catalogRank)) ||
        compareBinary(String(right.key), String(left.key)),
    )
    .slice(0, width);
}
