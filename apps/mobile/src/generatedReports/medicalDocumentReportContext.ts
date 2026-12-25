import { validDocumentExcerptCoverage } from './documentExcerptCoverage';
import { STORAGE_TABLES } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
import { assertConversationNotCancelled } from '../storage/conversationArtifactCancellation';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import {
  medicalDocumentPageCoverage,
  type MedicalDocumentPageCoverage,
  type SavedMedicalDocument,
  type SavedMedicalDocumentContext,
} from './medicalDocumentReportDisplay';

/** A saved report source; record sources list the storage rows they were read from. */
type SavedSource =
  | {
      readonly reference?: unknown;
      readonly documentExcerptCoverage?: unknown;
      readonly records?: readonly {
        readonly kind: string;
        readonly id: string;
      }[];
    }
  | object;

type Window = { readonly fromInclusive: string; readonly toExclusive: string };

const examDate = (value: unknown) =>
  typeof value === 'string' && value ? value.slice(0, 10) : null;

const time = (value: string) => Date.parse(value);

// A document that is marked as deleted is no document of the report.
const unmarked = (row: string, kind: 'evidence_span' | 'source_record') =>
  `NOT (${recordMarkedDeleted(`${row}.id`, `'${kind}'`)})`;

// Only stored positive integer page locators count. A text excerpt, missing
// OCR page or original PDF page total is not a searchable page witness.
const searchablePage = `CASE
  WHEN json_extract(span.payload_json, '$.locator.kind') = 'document_range'
   AND json_type(span.payload_json, '$.locator.pageNumber') = 'integer'
   AND json_extract(span.payload_json, '$.locator.pageNumber')
       BETWEEN 1 AND 9007199254740991
  THEN json_extract(span.payload_json, '$.locator.pageNumber')
  END`;

/**
 * Save time only: fixes the name, exam date and page of every imported
 * document excerpt the report read, and which current documents it did not
 * reflect and why. The result is stored with the report; display reads only
 * that stored copy and never these rows.
 */
export async function readMedicalDocumentReportContext(
  database: SqlDatabase,
  report: {
    readonly sources: readonly SavedSource[];
    readonly window?: Window;
    readonly signal?: AbortSignal;
  },
): Promise<SavedMedicalDocumentContext> {
  const spans = new Map<string, string>();
  const fullSpans = new Set<string>();
  for (const source of report.sources) {
    if (!('records' in source) || !('reference' in source)) continue;
    const span = source.records?.find(row => row.kind === 'evidence_span');
    if (span) {
      spans.set(span.id, stableJson(source.reference));
      if (source.documentExcerptCoverage === undefined) fullSpans.add(span.id);
      else if (
        !validDocumentExcerptCoverage(
          source.documentExcerptCoverage,
          source.reference,
        )
      )
        throw new Error('Invalid document window coverage.');
    }
  }
  const context: {
    citations: Record<string, SavedMedicalDocument & { page: number | null }>;
    documents: (SavedMedicalDocument & {
      read: boolean;
      exam: number;
      partial?: MedicalDocumentPageCoverage;
    })[];
  } = { citations: {}, documents: [] };
  // Plain reads before the save transaction; the report's own write still
  // checks every source is current.
  assertConversationNotCancelled(report.signal);
  const read = await database.execute(
    `SELECT span.id AS id,
         json_extract(span.payload_json, '$.effectiveAt') AS effective_at,
         json_extract(span.payload_json, '$.locator.pageNumber') AS page,
         json_extract(parent.payload_json, '$.title') AS title
       FROM ${STORAGE_TABLES.evidence_span.table} span
       JOIN ${STORAGE_TABLES.source_record.table} parent
         ON parent.id = json_extract(span.payload_json, '$.sourceRecordId')
       JOIN json_each(?) wanted ON wanted.value = span.id
       WHERE json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'
         AND ${unmarked('span', 'evidence_span')} AND ${unmarked('parent', 'source_record')}`,
    [JSON.stringify([...spans.keys()])],
  );
  // A started SQL operation may finish, but a retired owner cannot read the
  // next source category or receive data from a completed late operation.
  assertConversationNotCancelled(report.signal);
  for (const row of read.rows) {
    const key = spans.get(String(row.id));
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (!key || !title) continue;
    context.citations[key] = {
      title,
      examDate: examDate(row.effective_at),
      page: typeof row.page === 'number' ? row.page : null,
    };
  }
  assertConversationNotCancelled(report.signal);
  const all = await database.execute(
    `SELECT json_extract(parent.payload_json, '$.title') AS title,
         json_extract(parent.payload_json, '$.effectiveAt') AS effective_at,
         admitted.parent_id IS NOT NULL AS read_by_report,
         admitted.pages AS admitted_pages,
         CASE WHEN admitted.parent_id IS NOT NULL THEN (
           SELECT count(DISTINCT ${searchablePage})
           FROM ${STORAGE_TABLES.evidence_span.table} span
           WHERE json_extract(span.payload_json, '$.sourceRecordId') = parent.id
         ) END AS indexed_pages
       FROM ${STORAGE_TABLES.source_record.table} parent
       LEFT JOIN (
         SELECT json_extract(span.payload_json, '$.sourceRecordId') AS parent_id,
           count(DISTINCT CASE WHEN span.id IN (SELECT value FROM json_each(?))
             THEN ${searchablePage} END) AS pages
         FROM ${STORAGE_TABLES.evidence_span.table} span
         JOIN json_each(?) wanted ON wanted.value = span.id
         GROUP BY parent_id
       ) admitted ON admitted.parent_id = parent.id
       WHERE json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'
         AND ${unmarked('parent', 'source_record')}
       ORDER BY json_extract(parent.payload_json, '$.ingestedAt'), parent.id`,
    [JSON.stringify([...fullSpans]), JSON.stringify([...spans.keys()])],
  );
  assertConversationNotCancelled(report.signal);
  for (const row of all.rows) {
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (!title) continue;
    context.documents.push({
      title,
      examDate: examDate(row.effective_at),
      read: row.read_by_report === 1,
      partial: medicalDocumentPageCoverage(
        row.admitted_pages,
        row.indexed_pages,
      ),
      exam:
        typeof row.effective_at === 'string'
          ? time(row.effective_at)
          : Number.NaN,
    });
  }
  const unread = context.documents.filter(document => !document.read);
  const window = report.window;
  const outside = window
    ? unread.filter(
        ({ exam }) =>
          !Number.isNaN(exam) &&
          (exam < time(window.fromInclusive) ||
            exam >= time(window.toExclusive)),
      )
    : [];
  // Every unread current document that is not outside the report window is
  // listed as not_read, even when the report read other documents.
  const notRead = unread.filter(document => !outside.includes(document));
  const strip = ({ title, examDate: date }: SavedMedicalDocument) => ({
    title,
    examDate: date,
  });
  const partlyRead = context.documents.flatMap(document =>
    document.partial ? [{ ...strip(document), ...document.partial }] : [],
  );
  const notices = [
    ...(notRead.length
      ? [{ reason: 'not_read' as const, documents: notRead.map(strip) }]
      : []),
    ...(outside.length
      ? [{ reason: 'outside_period' as const, documents: outside.map(strip) }]
      : []),
    ...(partlyRead.length
      ? [{ reason: 'partially_read' as const, documents: partlyRead }]
      : []),
  ];
  // Always stored, even empty: a report without this field was saved
  // without document information and is told so at display.
  return { citations: context.citations, notices };
}

/** Adds the save-time document context to a report about to be stored. A
 * failed read saves the report without it; display then uses generic labels
 * and says new documents need a new report. */
export async function withMedicalDocumentContext<
  T extends { readonly sources: readonly SavedSource[] },
>(
  database: SqlDatabase,
  value: T,
  window?: Window,
  options: { readonly signal?: AbortSignal } = {},
): Promise<T> {
  try {
    const context = await readMedicalDocumentReportContext(database, {
      sources: value.sources,
      window,
      ...options,
    });
    assertConversationNotCancelled(options.signal);
    return { ...value, medicalDocuments: context };
  } catch {
    // Only ordinary source absence/errors may use the existing metadata
    // fallback; cancellation cannot turn into an admitted bare save.
    assertConversationNotCancelled(options.signal);
    return value;
  }
}
