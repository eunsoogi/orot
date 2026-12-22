import {
  localConversationMemoryIdPrefix,
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import {
  recentMaterialTimestamp,
  recentMaterialTimestampExpression,
} from './recentMaterialTimestamp';
import { conversationRemovalVersion } from '../storage/removedMaterialQuestion';
import type { GeneratedReportRow } from './types';
import { visitCatalogProjection } from './visitCatalogProjection';
import { catalogRows, markClosedOlderVersions } from './catalogRows';
import { summaryCatalogProjection } from './summaryCatalogProjection';
import {
  readIndexedRecentConversation,
  readIndexedRecentSummary,
  readIndexedRecentNotesAndVisits,
  mergeOrdinaryRecentRows,
} from './indexedRecentCatalogPrefixes';
import { conversationMaterialKind } from './conversationMaterialKind';

export type RecentMaterialRow =
  | GeneratedReportRow
  | {
      readonly key: string;
      readonly id: string;
      readonly origin: 'memory';
      readonly createdAt: string;
    };
export type CatalogCursor = Pick<GeneratedReportRow, 'createdAt' | 'key'>;

/** Discover typed saved outputs, not conversation wording. SQL returns metadata only.
 * Older summary stores remain metadata-visible without optional policy tables;
 * their unavailable flag never authorizes opening prose. Incomplete session fences opt out.
 * The (date,key) cursor is stable even when several outputs share one timestamp. */
export async function listGeneratedReports(
  database: SqlExecutor,
  before?: CatalogCursor,
  forRemoval = false,
  current?: () => boolean,
) {
  return (
    await readCatalog(database, before, false, undefined, 20, {
      forRemoval,
      current,
    })
  ).filter((row): row is GeneratedReportRow => row.origin !== 'memory');
}

/** Opens only current local note metadata and available generated results for the feed. */
export function listRecentMaterial(
  database: SqlDatabase,
  before?: CatalogCursor,
  signal?: AbortSignal,
) {
  return readCatalog(database, before, true, signal);
}

export async function readCatalog(
  database: SqlExecutor,
  before: CatalogCursor | undefined,
  feed: boolean,
  signal?: AbortSignal,
  limit = 20,
  options?: {
    exact?: Pick<GeneratedReportRow, 'key' | 'createdAt'>;
    forRemoval?: boolean;
    useRecentIndexes?: boolean;
    current?: () => boolean;
  },
): Promise<readonly RecentMaterialRow[]> {
  const current = () => !signal?.aborted && options?.current?.() !== false;
  if (!current()) return [];
  const exact = options?.exact;
  const tables = new Set(
    (
      await database.execute(
        "SELECT name FROM sqlite_master WHERE type='table'",
      )
    ).rows.map(r => r.name),
  );
  // An already-running native read can finish, but a retired page cannot start its content query.
  if (!current()) return [];
  const indexedSummaries =
    feed && options?.useRecentIndexes && !exact
      ? await readIndexedRecentSummary(database, tables, before, limit, current)
      : undefined;
  if (!current()) return [];
  const indexedConversations =
    feed && options?.useRecentIndexes && !exact
      ? await readIndexedRecentConversation(
          database,
          tables,
          before,
          limit,
          current,
        )
      : undefined;
  if (!current()) return [];
  const { notes, visits } =
    feed && options?.useRecentIndexes && !exact
      ? await readIndexedRecentNotesAndVisits(
          database,
          tables,
          before,
          limit,
          current,
        )
      : {};
  if (!current()) return [];
  const ranked = indexedSummaries || indexedConversations || notes || visits;
  const prefixes = [
    ...(indexedSummaries ?? []),
    ...(indexedConversations ?? []),
    ...(notes ?? []),
    ...(visits ?? []),
  ];
  const queries: string[] = [];
  if (tables.has('symptom_summary_runs') && !indexedSummaries)
    queries.push(summaryCatalogProjection(tables, feed));
  if (tables.has('visit_questions') && !visits)
    queries.push(visitCatalogProjection(tables, feed));
  if (
    !indexedConversations &&
    [
      'conversation_artifacts',
      'conversation_artifact_sessions',
      'conversation_artifact_generation',
      'conversation_invalid_parents',
      'conversation_deleted_artifacts',
    ].every(table => tables.has(table))
  )
    queries.push(`
    SELECT 'conversation:'||a.id AS key,a.id,'conversation' AS origin,${conversationMaterialKind(tables)} AS kind,
      a.created_at AS createdAt,EXISTS(SELECT 1 FROM conversation_invalid_parents i WHERE i.id=a.id) AS unavailable,
      ${options?.forRemoval && !feed ? conversationRemovalVersion(tables) : 'NULL'} AS removalVersion
    FROM conversation_artifacts a JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.hidden=0
    JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
    WHERE NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)`);
  const includeNotes = feed && !notes && tables.has('manual_history_entries');
  if (includeNotes) {
    // Match the shared protected Memory reader's current manual-history identities
    // without selecting note text, projection vectors, or maintenance APIs.
    queries.push(`SELECT 'memory:'||m.id AS key,m.id,'memory' AS origin,
      'saved_memory' AS kind,m.recorded_at AS createdAt,0 AS unavailable,NULL AS removalVersion
      FROM manual_history_entries m
      WHERE m.entry_kind='note' AND substr(m.id,1,?)=?
      AND NOT EXISTS(SELECT 1 FROM manual_history_entries successor WHERE successor.supersedes_id=m.id)`);
  }
  if (!queries.length)
    return catalogRows(
      mergeOrdinaryRecentRows([], prefixes, limit),
      feed,
      options?.forRemoval,
    );
  // The recent feed uses absolute instants and admits only available catalog rows.
  // The browser keeps its historical behavior, including unavailable recovery entries.
  const clock = feed
    ? localQueryTimestampKeyExpression(
        recentMaterialTimestampExpression('createdAt'),
      )
    : 'createdAt';
  const cursor = before
    ? feed
      ? localQueryTimestampKey(recentMaterialTimestamp(before.createdAt))
      : before.createdAt
    : null;
  const result = await database.execute(
    `SELECT *${ranked ? `,${clock} AS catalogRank` : ''} FROM (${queries.join(' UNION ALL ')}) material
    WHERE kind IS NOT NULL AND julianday(createdAt) IS NOT NULL AND createdAt GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'
      ${feed ? 'AND unavailable=0' : ''}
      ${exact ? 'AND key=? AND createdAt=?' : ''}
      AND (? IS NULL OR ${clock}<? OR (${clock}=? AND key COLLATE BINARY<?))
    ORDER BY ${clock} DESC,key COLLATE BINARY DESC LIMIT ${limit}`,
    [
      ...(includeNotes
        ? [
            localConversationMemoryIdPrefix.length,
            localConversationMemoryIdPrefix,
          ]
        : []),
      ...(exact ? [exact.key, exact.createdAt] : []),
      cursor,
      cursor,
      cursor,
      before?.key ?? null,
    ],
  );
  if (!current()) return [];
  const rows = ranked
    ? mergeOrdinaryRecentRows(result.rows, prefixes, limit)
    : result.rows;
  const listed = catalogRows(rows, feed, options?.forRemoval);
  if (feed || !options?.forRemoval || !tables.has('daily_report_heads'))
    return listed;
  const marked = await markClosedOlderVersions(database, listed);
  return current() ? marked : [];
}

/** Entry for the existing protected native page transaction and tap stamps. */
export function readProtectedOrdinaryCatalog(
  tx: SqlExecutor,
  before?: CatalogCursor,
  signal?: AbortSignal,
  limit?: number,
) {
  return readCatalog(tx, before, true, signal, limit, {
    useRecentIndexes: true,
  });
}
