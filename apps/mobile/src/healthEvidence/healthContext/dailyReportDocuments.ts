import { recordDailyReadMembership } from './dailyReportSourceMembership';
import {
  compareTimestamps,
  type DailyReportSourceCoverage,
  type EvidenceSpan,
  type SourceRecord,
} from '@orot/domain';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  parseRecord,
  STORAGE_TABLES,
  type SqlExecutor,
} from '@orot/storage';
import {
  readOptionalDailyDocumentInventory,
  unavailableDocumentInventory,
  unavailableOutsideDayCount,
  type DailyReportDocumentReadOptions,
} from './dailyReportDocumentInventory';
import { candidateScopeCondition } from '../evidenceCandidateScope';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';
import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';
import type { SnapshotRevisionInput } from './finishDailyReportSnapshot';
import {
  dailyReportSourceRecordIsAvailable,
  type DailyReportCalendarWindow,
} from './dailyReportWindow';

/** Imported documents considered for one day, and excerpts sent per day. */
const documentLimit = 100;
const excerptLimit = 12;

type Row = Record<string, unknown>;
const payload = (row: Row) =>
  typeof row.payload_json === 'string'
    ? (JSON.parse(row.payload_json) as Record<string, unknown>)
    : undefined;

/**
 * Generation only: imported medical documents that belong to the report day,
 * read in the snapshot transaction. A document belongs to the day when its
 * user-confirmed exam date falls on it or it was imported that day; it is
 * dated by its exam date, else its import time, and an undated document is
 * never given an estimated exam date. Each admitted document is followed by
 * its extracted excerpts. Documents left out are counted in coverage with the
 * reason; their titles and contents are not read. The day's documents are
 * selected before any limit applies, so older history never displaces them.
 */
export async function readDailyReportDocuments(
  tx: SqlExecutor,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
  options: DailyReportDocumentReadOptions,
): Promise<{
  values: LocalHealthEvidenceRecord[];
  revisions: SnapshotRevisionInput[];
  coverage?: DailyReportSourceCoverage;
}> {
  const values: LocalHealthEvidenceRecord[] = [];
  const revisions: SnapshotRevisionInput[] = [];
  if (!calendar.dataWindow) return { values, revisions };
  const selected = candidateScopeCondition('source_record', scope);
  const ingestion = localQueryTimestampKeyExpression('r.ingested_at');
  const examKey = localQueryTimestampKeyExpression(
    "json_extract(r.payload_json, '$.effectiveAt')",
  );
  const { fromInclusive } = calendar.interval;
  const day = [
    localQueryTimestampKey(fromInclusive),
    localQueryTimestampKey(calendar.effectiveCutoff),
  ];
  // Only documents of the day are read; older history never takes their place.
  const ofDay = `((${examKey} >= ? AND ${examKey} < ?) OR (${ingestion} >= ? AND ${ingestion} < ?))`;
  const scopeTail = `AND json_extract(r.payload_json, '$.sourceKind') = 'medical_document' AND ${ingestion} <= ?`;
  const scoped = `${selected.sql} ${scopeTail}`;
  const scopedParameters = [
    ...selected.parameters,
    localQueryTimestampKey(calendar.generationCutoff),
  ];
  const inventory = await readOptionalDailyDocumentInventory(
    'inventory',
    scope,
    options,
    () =>
      tx.execute(
        `SELECT r.id, r.payload_json FROM ${STORAGE_TABLES.source_record.table} r
        WHERE ${scoped} AND ${ofDay}
        ORDER BY r.ingested_at, r.id LIMIT ${documentLimit + 1}`,
        [...scopedParameters, ...day, ...day],
      ),
  );
  if (!inventory)
    return {
      values,
      revisions,
      coverage: {
        source: 'medical_document',
        status: 'unknown',
        limitationCodes: [unavailableDocumentInventory],
      },
    };
  const { rows } = inventory;
  const capture = (tail: string, mode: 'content' | 'count') =>
    recordDailyReadMembership(
      options.membership,
      'source_record',
      scope,
      `${scopeTail} AND ${tail}`,
      [localQueryTimestampKey(calendar.generationCutoff), ...day, ...day],
      mode,
    );
  capture(ofDay, 'content');
  // Documents of other days are only counted, never read.
  const outsideInventory = await readOptionalDailyDocumentInventory(
    'outside-day-count',
    scope,
    options,
    () =>
      tx.execute(
        `SELECT count(*) AS count FROM ${STORAGE_TABLES.source_record.table} r
        WHERE ${scoped} AND NOT ${ofDay}`,
        [...scopedParameters, ...day, ...day],
      ),
  );
  if (outsideInventory) capture(`NOT ${ofDay}`, 'count');
  let outside = Number(outsideInventory?.rows[0]?.count ?? 0);
  if (outsideInventory && !rows.length && !outside)
    return { values, revisions };
  const inDay = (at: string | undefined) =>
    !!at &&
    compareTimestamps(at, fromInclusive) >= 0 &&
    compareTimestamps(at, calendar.effectiveCutoff) < 0;
  const spans = candidateScopeCondition('evidence_span', scope);
  let unreadable = 0;
  let omitted = 0;
  let undated = false;
  let excerpts = 0;
  for (const row of rows.slice(0, documentLimit)) {
    const raw = payload(row);
    if (!raw) {
      unreadable++;
      continue;
    }
    const document = parseRecord('source_record', raw) as SourceRecord;
    if (document.id !== row.id)
      throw new Error('Daily report document identity mismatch.');
    const exam = document.effectiveAt;
    const startInclusive = inDay(exam)
      ? exam!
      : inDay(document.ingestedAt)
        ? document.ingestedAt
        : undefined;
    const record = startInclusive && {
      source: 'source_record',
      recordId: document.id,
      occurrence: { startInclusive },
      ingestedAt: document.ingestedAt,
    };
    if (!record || !dailyReportSourceRecordIsAvailable(record, calendar)) {
      outside++;
      continue;
    }
    const spanTail = `AND json_extract(r.payload_json, '$.sourceRecordId') = ? AND ${ingestion} <= ?`;
    const spanParameters = [
      document.id,
      localQueryTimestampKey(calendar.generationCutoff),
    ];
    recordDailyReadMembership(
      options.membership,
      'evidence_span',
      scope,
      spanTail,
      spanParameters,
    );
    const read = (
      await tx.execute(
        `SELECT r.id, r.payload_json FROM ${STORAGE_TABLES.evidence_span.table} r
          WHERE ${spans.sql} ${spanTail}
          ORDER BY coalesce(json_extract(r.payload_json, '$.pageNumber'), 0),
            coalesce(json_extract(r.payload_json, '$.locator.startOffset'), 0), r.id`,
        [...spans.parameters, ...spanParameters],
      )
    ).rows.flatMap(span => {
      const value = payload(span);
      if (!value) return [];
      const excerpt = parseRecord('evidence_span', value) as EvidenceSpan;
      // Match the selected SQL row and owning document before admitting lineage.
      if (excerpt.id !== span.id || excerpt.sourceRecordId !== document.id)
        throw new Error('Daily report document excerpt identity mismatch.');
      return [{ value, span: excerpt }];
    });
    if (!read.length) {
      unreadable++;
      continue;
    }
    if (excerpts >= excerptLimit) {
      omitted++;
      continue;
    }
    if (!exam) undated = true;
    const admit = (
      kind: 'source_record' | 'evidence_span',
      item: SourceRecord | EvidenceSpan,
      json: Record<string, unknown>,
    ) => {
      revisions.push({
        record: {
          ...record,
          source: kind,
          recordId: item.id,
          ingestedAt: item.ingestedAt,
        },
        payload: json,
        lineage: { source: kind, recordId: item.id, kind, localId: item.id },
      });
      values.push({ kind, record: item } as LocalHealthEvidenceRecord);
    };
    admit('source_record', document, raw);
    const kept = read.slice(0, excerptLimit - excerpts);
    if (kept.length < read.length) omitted++;
    excerpts += kept.length;
    for (const { value, span } of kept) admit('evidence_span', span, value);
  }
  if (rows.length > documentLimit) omitted++;
  return {
    values,
    revisions,
    coverage: {
      source: 'medical_document',
      status:
        !outsideInventory && !values.length
          ? 'unknown'
          : unreadable || omitted || !outsideInventory
            ? 'partial'
            : 'available',
      limitationCodes: [
        ...(outside ? ['documents_outside_day'] : []),
        ...(!outsideInventory ? [unavailableOutsideDayCount] : []),
        ...(undated ? ['exam_date_unknown'] : []),
        ...(unreadable ? ['document_text_unavailable'] : []),
        ...(omitted ? ['document_excerpts_omitted'] : []),
      ],
    },
  };
}
