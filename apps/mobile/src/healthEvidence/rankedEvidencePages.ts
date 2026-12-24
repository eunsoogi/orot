import {
  STORAGE_TABLES,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import {
  MEDICAL_DOCUMENT_SPAN_CONDITION,
  candidateScopeCondition,
  evidenceQueryTerms,
} from './evidenceCandidateScope';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import type { RecordKind, SqlExecutor, SqlValue } from '@orot/storage';
import {
  appendHealthEvidenceRows,
  checkHealthEvidenceAbort,
} from './localEvidenceQueries';
import type { LocalHealthEvidenceRecord } from './localEvidenceQueries';
import { HEALTH_OVERVIEW_PRIORITY_SQL } from './healthOverviewScope';
import { buildPrunedObservationDiversitySql } from './prunedObservationRankingSql';
import {
  EVIDENCE_SPAN_MATCH_TEXT,
  medicalDocumentAdmission,
} from './medicalDocumentMatch';

export interface RankedEvidenceCursor {
  readonly score: number;
  readonly timeKey: string;
  readonly diversityRank: number;
  readonly id: string;
}

export interface RankedEvidencePage {
  readonly records: readonly LocalHealthEvidenceRecord[];
  readonly nextCursor: RankedEvidenceCursor | null;
  /** Unsafe payloads were omitted; a remaining ranked page alone is not a coverage gap. */
  readonly incomplete: boolean;
}

/**
 * Ranks within SQL, crossing only one bounded payload page into JavaScript.
 * Matching text precedes recency; equal ranks use time and ID for stable paging.
 * A cursor belongs to the same kind/query and does not promise snapshot isolation
 * across concurrent edits. Callers must revalidate selected citations separately.
 */
export async function readRankedEvidencePage(
  executor: SqlExecutor,
  kind: RecordKind,
  query: string,
  options: {
    readonly limit?: number;
    readonly cursor?: RankedEvidenceCursor | null;
    readonly signal?: AbortSignal;
    readonly scope?: EvidenceCandidateScope;
  } = {},
): Promise<RankedEvidencePage> {
  checkHealthEvidenceAbort(options.signal);
  const limit = options.limit ?? 16;
  if (
    !Object.hasOwn(STORAGE_TABLES, kind) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    query.length > 1000
  ) {
    throw new RangeError('Invalid ranked evidence page request.');
  }
  // Literal query values are bound, including app-owned translations of stored concept names.
  const terms = evidenceQueryTerms(query);
  const documentExcerpts = kind === 'evidence_span';
  // Imported document excerpts match on their own text plus the parent title,
  // never on stored IDs or timestamps (see medicalDocumentMatch).
  const foldedText = documentExcerpts
    ? EVIDENCE_SPAN_MATCH_TEXT
    : 'lower(r.payload_json)';
  // A document browse (only imported documents are selected) skips the
  // query-word admission; the query still orders the page.
  const browse =
    options.scope?.selection === 'medical_documents' &&
    options.scope.documentBrowse === true;
  const admission =
    documentExcerpts && !browse
      ? medicalDocumentAdmission(query, terms)
      : undefined;
  const score =
    options.scope?.selection === 'health_overview' &&
    kind === 'health_observation'
      ? HEALTH_OVERVIEW_PRIORITY_SQL
      : terms.length
        ? `(SELECT ${terms
            .map(() => 'CASE WHEN instr(folded.text, ?) > 0 THEN 1 ELSE 0 END')
            .join(' + ')} FROM (SELECT ${foldedText} AS text LIMIT 1) folded)`
        : '0';
  const cursor = options.cursor;
  // An imported document is admitted only for a query it actually matches;
  // zero-score documents must not fill an unrelated feature's page. A period that names its
  // days admits documents by exam date; any other period keeps date-unknown ones, labelled.
  const scope = candidateScopeCondition(kind, options.scope, {
    includeDateUnknown: documentExcerpts,
  });
  const scoreParameters =
    options.scope?.selection === 'health_overview' &&
    kind === 'health_observation'
      ? []
      : terms;
  const pruneZeroScore =
    kind === 'health_observation' &&
    !cursor &&
    !browse &&
    terms.length > 0 &&
    options.scope?.selection !== 'health_overview';
  const parameters: SqlValue[] = pruneZeroScore
    ? [
        ...scoreParameters,
        ...scope.parameters,
        ...scoreParameters,
        ...scope.parameters,
      ]
    : [
        ...scoreParameters,
        ...scope.parameters,
        // The document match filter binds only terms that may admit a document.
        ...(admission?.parameters ?? []),
      ];
  // A browse page is read once to fill one tool result; it is never paged.
  if (cursor && browse) throw new RangeError('A document browse is not paged.');
  if (cursor) {
    if (
      !Number.isSafeInteger(cursor.score) ||
      cursor.score < 0 ||
      typeof cursor.timeKey !== 'string' ||
      !Number.isSafeInteger(cursor.diversityRank) ||
      cursor.diversityRank < 1 ||
      typeof cursor.id !== 'string'
    ) {
      throw new RangeError('Invalid ranked evidence cursor.');
    }
    parameters.push(
      cursor.score,
      cursor.score,
      cursor.diversityRank,
      cursor.score,
      cursor.diversityRank,
      cursor.timeKey,
      cursor.score,
      cursor.diversityRank,
      cursor.timeKey,
      cursor.id,
    );
  }
  parameters.push(limit + 1);
  const time = localQueryTimestampKeyExpression('r.effective_at');
  // LIMIT keeps the correlated fold from being flattened and repeated for each term.
  // Only one row's text is folded at a time; the materialized corpus contains keys, not payloads.
  const scored = `SELECT r.id, (${score}) AS score,
    CASE WHEN r.effective_at IS NULL THEN '' ELSE (${time}) END AS sort_time,
    json_extract(r.payload_json, ${
      browse ? "'$.sourceRecordId'" : "'$.concept'"
    }) AS concept${
      // Reading order inside a document: page number as a number (1, 2, …,
      // 10), then text offset. Imported page IDs are random UUIDs.
      browse
        ? `, coalesce(json_extract(r.payload_json, '$.pageNumber'),
      json_extract(r.payload_json, '$.locator.pageNumber')) AS page_number,
      json_extract(r.payload_json, '$.locator.startOffset') AS start_offset`
        : ''
    }
    FROM ${STORAGE_TABLES[kind].table} r WHERE ${scope.sql}${
      admission
        ? ` AND (${admission.sql} OR NOT ${MEDICAL_DOCUMENT_SPAN_CONDITION})`
        : ''
    }`;
  // Health diversity needs two sorts. Compute its score/time once before the window stage.
  // A document browse ranks each document's excerpts (`concept` holds the
  // document ID) by score, then page order, and orders by that rank first, so
  // every document's best excerpt (its first page on a tie) precedes any
  // document's second excerpt and a long or date-unknown document is not
  // crowded out by another document's pages.
  const diversity = pruneZeroScore
    ? buildPrunedObservationDiversitySql({
        scoreSql: score,
        scopeSql: scope.sql,
        limit,
      })
    : kind === 'health_observation' || browse
      ? `WITH scored AS MATERIALIZED (${scored})
        SELECT id, score, sort_time, row_number() OVER (
          PARTITION BY concept ORDER BY score DESC, ${
            browse
              ? 'page_number IS NULL, page_number ASC, start_offset ASC,'
              : 'sort_time DESC,'
          } id ASC
        ) AS diversity_rank FROM scored`
      : `SELECT id, score, sort_time, 1 AS diversity_rank FROM (${scored})`;
  const order = (alias: string, id: string) =>
    browse
      ? `${alias}.diversity_rank ASC, ${alias}.score DESC, ${alias}.sort_time DESC, ${id} ASC`
      : `${alias}.score DESC, ${alias}.diversity_rank ASC, ${alias}.sort_time DESC, ${id} ASC`;
  const result = await executor.execute(
    `SELECT r.id, page.score, page.sort_time, page.diversity_rank,
       r.payload_json,
       length(CAST(r.payload_json AS BLOB)) AS payload_bytes
     FROM ${STORAGE_TABLES[kind].table} r JOIN (
       SELECT ranked.* FROM (${diversity}) ranked
     ${
       cursor
         ? `WHERE ranked.score < ?
       OR (ranked.score = ? AND ranked.diversity_rank > ?)
       OR (ranked.score = ? AND ranked.diversity_rank = ? AND ranked.sort_time < ?)
       OR (ranked.score = ? AND ranked.diversity_rank = ? AND ranked.sort_time = ? AND ranked.id > ?)`
         : ''
     }
       ORDER BY ${order('ranked', 'ranked.id')} LIMIT ?
     ) page ON page.id = r.id
     ORDER BY ${order('page', 'r.id')}`,
    parameters,
  );
  // Native SQL cannot be interrupted by this port; never publish a cancelled read.
  checkHealthEvidenceAbort(options.signal);
  const pageRows = result.rows.slice(0, limit);
  const records: LocalHealthEvidenceRecord[] = [];
  const unsafeKinds = new Set<RecordKind>();
  appendHealthEvidenceRows(kind, pageRows, limit, records, unsafeKinds);
  const last = pageRows[pageRows.length - 1];
  if (
    last &&
    (typeof last.id !== 'string' ||
      typeof last.sort_time !== 'string' ||
      typeof last.score !== 'number' ||
      typeof last.diversity_rank !== 'number')
  ) {
    throw new Error('Invalid ranked evidence result cursor.');
  }
  return {
    records,
    incomplete: unsafeKinds.size > 0,
    nextCursor:
      result.rows.length > limit && last
        ? {
            id: last.id as string,
            score: last.score as number,
            timeKey: last.sort_time as string,
            diversityRank: last.diversity_rank as number,
          }
        : null,
  };
}
