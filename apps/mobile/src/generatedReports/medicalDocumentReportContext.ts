import { STORAGE_TABLES } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { assertConversationNotCancelled } from '../storage/conversationArtifactCancellation';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import type {
  SavedMedicalDocument,
  SavedMedicalDocumentContext,
} from './medicalDocumentReportDisplay';

/** A saved report source; record sources list the storage rows they were read from. */
type SavedSource =
  | {
      readonly reference?: unknown;
      readonly records?: readonly {
        readonly kind: string;
        readonly id: string;
      }[];
    }
  | object;

type Window = { readonly fromInclusive: string; readonly toExclusive: string };

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const examDate = (value: unknown) =>
  typeof value === 'string' && value ? value.slice(0, 10) : null;

const time = (value: string) => Date.parse(value);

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
    /** List every unread current document, even when the report read others. */
    readonly listUnreadWhenPartial?: boolean;
    readonly signal?: AbortSignal;
  },
): Promise<SavedMedicalDocumentContext> {
  const spans = new Map<string, string>();
  for (const source of report.sources) {
    if (!('records' in source) || !('reference' in source)) continue;
    const span = source.records?.find(row => row.kind === 'evidence_span');
    if (span) spans.set(span.id, stableJson(source.reference));
  }
  const context: {
    citations: Record<string, SavedMedicalDocument & { page: number | null }>;
    documents: (SavedMedicalDocument & { read: boolean; exam: number })[];
  } = { citations: {}, documents: [] };
  // Plain reads before the save transaction; the report's own write still
  // checks every source is current.
  assertConversationNotCancelled(report.signal);
  const read = await database.execute(
    `SELECT span.id AS id, span.payload_json AS span_json,
         json_extract(parent.payload_json, '$.title') AS title
       FROM ${STORAGE_TABLES.evidence_span.table} span
       JOIN ${STORAGE_TABLES.source_record.table} parent
         ON parent.id = json_extract(span.payload_json, '$.sourceRecordId')
       JOIN json_each(?) wanted ON wanted.value = span.id
       WHERE json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'`,
    [JSON.stringify([...spans.keys()])],
  );
  // A started SQL operation may finish, but a retired owner cannot read the
  // next source category or receive data from a completed late operation.
  assertConversationNotCancelled(report.signal);
  for (const row of read.rows) {
    const span = object(JSON.parse(String(row.span_json)));
    const key = spans.get(String(row.id));
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (!span || !key || !title) continue;
    const page = object(span.locator)?.pageNumber;
    context.citations[key] = {
      title,
      examDate: examDate(span.effectiveAt),
      page: typeof page === 'number' ? page : null,
    };
  }
  assertConversationNotCancelled(report.signal);
  const all = await database.execute(
    `SELECT json_extract(parent.payload_json, '$.title') AS title,
         json_extract(parent.payload_json, '$.effectiveAt') AS effective_at,
         EXISTS (
           SELECT 1 FROM ${STORAGE_TABLES.evidence_span.table} span
           JOIN json_each(?) wanted ON wanted.value = span.id
           WHERE json_extract(span.payload_json, '$.sourceRecordId') = parent.id
         ) AS read_by_report
       FROM ${STORAGE_TABLES.source_record.table} parent
       WHERE json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'
       ORDER BY json_extract(parent.payload_json, '$.ingestedAt'), parent.id`,
    [JSON.stringify([...spans.keys()])],
  );
  assertConversationNotCancelled(report.signal);
  for (const row of all.rows) {
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (!title) continue;
    context.documents.push({
      title,
      examDate: examDate(row.effective_at),
      read: row.read_by_report === 1,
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
  // A report that read no document at all does not reflect any of them. A
  // report whose document read is bounded (Disease Possibility) may read some
  // documents and not others, so it lists every unread one; a summary that
  // searches documents by topic keeps naming them only when it read none.
  const notRead =
    report.listUnreadWhenPartial || !context.documents.some(d => d.read)
      ? unread.filter(document => !outside.includes(document))
      : [];
  const strip = ({ title, examDate: date }: SavedMedicalDocument) => ({
    title,
    examDate: date,
  });
  const notices = [
    ...(notRead.length
      ? [{ reason: 'not_read' as const, documents: notRead.map(strip) }]
      : []),
    ...(outside.length
      ? [{ reason: 'outside_period' as const, documents: outside.map(strip) }]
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
  options: {
    readonly listUnreadWhenPartial?: boolean;
    readonly signal?: AbortSignal;
  } = {},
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
