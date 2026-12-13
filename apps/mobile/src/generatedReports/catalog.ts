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
import { visibleSummary } from '../storage/symptomSummaryQuarantine';
import type { GeneratedReportRow } from './types';
import { visitCatalogProjection } from './visitCatalogProjection';
import { rememberRecentSummaryStamp } from './catalogRowOwner';
import { summaryCatalogRevisions } from '../storage/summaryCatalogRevisions';
import { conversationCatalogArtifactPredicate } from './conversationCatalogExclusions';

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
  database: SqlDatabase,
  before?: CatalogCursor,
  forRemoval = false,
) {
  return (
    await readCatalog(database, before, false, undefined, 20, { forRemoval })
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
  },
): Promise<readonly RecentMaterialRow[]> {
  if (signal?.aborted) return [];
  const exact = options?.exact;
  const tables = new Set(
    (
      await database.execute(
        "SELECT name FROM sqlite_master WHERE type='table'",
      )
    ).rows.map(r => r.name),
  );
  // An already-running native read can finish, but a retired page cannot start its content query.
  if (signal?.aborted) return [];
  const queries: string[] = [];
  if (tables.has('symptom_summary_runs')) {
    const daily = tables.has('daily_report_revisions');
    const versioned = tables.has(summaryCatalogRevisions);
    const removalVersion = versioned
      ? daily
        ? 'CASE WHEN d.run_id IS NOT NULL THEN json_array(COALESCE(v.revision,0),d.identity_key,d.revision) ELSE CAST(COALESCE(v.revision,0) AS TEXT) END'
        : 'CAST(COALESCE(v.revision,0) AS TEXT)'
      : 'NULL';
    const summaryGuardTables = [
      'symptom_summary_sources',
      'legacy_symptom_deleted',
      'agent_memory_records',
      'symptom_summary_periods',
      'symptom_entries',
    ].every(table => tables.has(table));
    const summaryVisibility = !feed
      ? '1'
      : summaryGuardTables
        ? visibleSummary
        : '0';
    const currentDaily =
      !feed || !daily
        ? '1'
        : tables.has('daily_report_heads')
          ? '(d.run_id IS NULL OR EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id=d.run_id AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision))'
          : 'd.run_id IS NULL';
    const invalid = tables.has('conversation_invalid_summaries')
      ? 'EXISTS(SELECT 1 FROM conversation_invalid_summaries i WHERE i.id=r.id)'
      : '1';
    // A change marker set after saving never withdraws a saved Disease
    // Possibility or the active daily report from the list: they are shown
    // as saved. A superseded daily run keeps its tombstone; deleted rows leave
    // the list on write.
    const savedAsSaved = `(json_extract(r.result_json,'$.analysis.presentation') = 'symptom_summary'${
      daily
        ? ` OR (d.run_id IS NOT NULL AND ${
            tables.has('daily_report_heads')
              ? 'NOT EXISTS (SELECT 1 FROM daily_report_heads h WHERE h.active_run_id=d.run_id AND h.deleted=0 AND h.identity_key=d.identity_key AND h.revision=d.revision)'
              : '1'
          })`
        : ''
    })`;
    const quarantine = tables.has('summary_period_policy')
      ? "EXISTS(SELECT 1 FROM summary_period_policy p WHERE p.summary_id=r.id AND p.status='quarantined')"
      : '1';
    // Metadata only: a positive reason from the original protected append may
    // keep this exact historical row selectable. The detail still requires a
    // current owner/lock witness and rereads the exact body; no link is admitted.
    const readableHistory =
      daily &&
      summaryGuardTables &&
      tables.has('conversation_invalid_summaries') &&
      tables.has('summary_period_policy') &&
      tables.has('standalone_summary_body_receipts')
        ? `d.run_id IS NULL
          AND json_extract(r.result_json, '$.analysis.presentation') = 'symptom_summary'
          AND json_extract(r.result_json, '$.inputLineage') = 'complete'
          AND json_extract(r.result_json, '$.createdAt') = r.created_at
          AND EXISTS (SELECT 1 FROM summary_period_policy p WHERE p.summary_id=r.id AND p.status='current')
          AND EXISTS (SELECT 1 FROM standalone_summary_body_receipts b WHERE b.summary_id=r.id AND b.source_revision=1)
          AND (${visibleSummary})`
        : '0';
    queries.push(`SELECT 'summary:'||r.id AS key,r.id,'summary' AS origin,
      CASE ${daily ? "WHEN d.run_id IS NOT NULL THEN 'daily_report'" : ''}
        WHEN json_extract(r.result_json,'$.analysis.presentation')='symptom_summary' THEN 'health_summary'
        ELSE 'possibilities' END AS kind,r.created_at AS createdAt,
      ((${invalid}) AND ${savedAsSaved} AND NOT COALESCE((${readableHistory}), 0)) OR (${quarantine}) AS unavailable,
      ${removalVersion} AS removalVersion
      FROM symptom_summary_runs r ${daily ? 'LEFT JOIN daily_report_revisions d ON d.run_id=r.id' : ''}
      ${versioned ? `LEFT JOIN ${summaryCatalogRevisions} v ON v.summary_id=r.id` : ''}
      WHERE (${summaryVisibility}) AND (${currentDaily}) AND json_valid(r.result_json) AND (
        ${daily ? 'd.run_id IS NOT NULL OR' : ''}
        (json_type(r.result_json,'$.analysis.hypotheses')='array'
         AND json_extract(r.result_json,'$.id')=r.id
         AND json_type(r.result_json,'$.sources')='array'
         AND json_type(r.result_json,'$.modelId')='text'
         AND json_type(r.result_json,'$.providerId')='text'
         AND (json_type(r.result_json,'$.analysis.presentation') IS NULL OR json_extract(r.result_json,'$.analysis.presentation')='symptom_summary')))`);
  }
  if (tables.has('visit_questions'))
    queries.push(visitCatalogProjection(tables, feed));
  if (
    [
      'conversation_artifacts',
      'conversation_artifact_sessions',
      'conversation_artifact_generation',
      'conversation_invalid_parents',
      'conversation_deleted_artifacts',
    ].every(table => tables.has(table))
  )
    queries.push(`
    SELECT 'conversation:'||a.id AS key,a.id,'conversation' AS origin,'possibilities' AS kind,
      a.created_at AS createdAt,EXISTS(SELECT 1 FROM conversation_invalid_parents i WHERE i.id=a.id) AS unavailable,
      ${options?.forRemoval && !feed ? conversationRemovalVersion(tables) : 'NULL'} AS removalVersion
    FROM conversation_artifacts a JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.hidden=0
    JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
    WHERE (${conversationCatalogArtifactPredicate})
      AND NOT EXISTS(SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)`);
  const includeNotes = feed && tables.has('manual_history_entries');
  if (includeNotes) {
    // Match the shared protected Memory reader's current manual-history identities
    // without selecting note text, projection vectors, or maintenance APIs.
    queries.push(`SELECT 'memory:'||m.id AS key,m.id,'memory' AS origin,
      'saved_memory' AS kind,m.recorded_at AS createdAt,0 AS unavailable,NULL AS removalVersion
      FROM manual_history_entries m
      WHERE m.entry_kind='note' AND substr(m.id,1,?)=?
      AND NOT EXISTS(SELECT 1 FROM manual_history_entries successor WHERE successor.supersedes_id=m.id)`);
  }
  if (!queries.length) return [];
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
    `SELECT * FROM (${queries.join(' UNION ALL ')}) material
    WHERE julianday(createdAt) IS NOT NULL AND createdAt GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'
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
  return result.rows
    .filter(
      r =>
        typeof r.createdAt === 'string' &&
        Number.isFinite(Date.parse(r.createdAt)),
    )
    .map(r =>
      r.origin === 'memory'
        ? {
            key: String(r.key),
            id: 'manual-history:' + String(r.id),
            origin: 'memory',
            createdAt: String(r.createdAt),
          }
        : rememberRecentSummaryStamp(feed, r.removalVersion, {
            key: String(r.key),
            id: String(r.id),
            origin: r.origin as GeneratedReportRow['origin'],
            kind: r.kind as GeneratedReportRow['kind'],
            createdAt: String(r.createdAt),
            unavailable: r.unavailable === 1,
            ...(!feed &&
            options?.forRemoval &&
            typeof r.removalVersion === 'string'
              ? { removalVersion: r.removalVersion }
              : {}),
          }),
    );
}
