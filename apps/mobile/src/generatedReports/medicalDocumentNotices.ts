import { STORAGE_TABLES } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';
import { t } from '../i18n';

/** A saved report source; record sources list the storage rows they were read from. */
type SavedReadSource =
  | {
      readonly records?: readonly {
        readonly kind: string;
        readonly id: string;
      }[];
    }
  | object;

type Window = { readonly fromInclusive: string; readonly toExclusive: string };

type Document = {
  readonly id: string;
  readonly title: string;
  readonly ingestedAt?: string;
  readonly effectiveAt?: string;
};

const MAX_NAMED = 3;

function names(documents: readonly Document[]) {
  const named = documents
    .slice(0, MAX_NAMED)
    .map(document =>
      t('medicalDocument.notice.document', {
        title: document.title,
        date: document.effectiveAt
          ? t('medicalDocument.citation.examDate', {
              date: document.effectiveAt.slice(0, 10),
            })
          : t('medicalDocument.citation.examDateUnknown'),
      }),
    )
    .join(', ');
  const rest = documents.length - MAX_NAMED;
  return rest > 0
    ? `${named} ${t('medicalDocument.notice.more', { count: rest })}`
    : named;
}

const time = (value: string | undefined) =>
  value ? Date.parse(value) : Number.NaN;

/**
 * Explains which current imported documents a saved report does not reflect,
 * and why. A saved report is never rewritten: documents imported after it was
 * made, or not read when it was made, need a new report; for a period summary,
 * a document whose exam date is outside the period is not used. Read from the
 * current stored rows at display time; nothing here is saved.
 */
export async function readMedicalDocumentNotices(
  tx: SqlExecutor,
  report: {
    readonly createdAt: string;
    readonly sources: readonly SavedReadSource[];
    readonly window?: Window;
  },
): Promise<readonly string[]> {
  const readSpans = [
    ...new Set(
      report.sources.flatMap(source =>
        ('records' in source ? (source.records ?? []) : [])
          .filter(record => record.kind === 'evidence_span')
          .map(record => record.id),
      ),
    ),
  ];
  const { rows } = await tx.execute(
    `SELECT parent.id AS id,
       json_extract(parent.payload_json, '$.title') AS title,
       json_extract(parent.payload_json, '$.ingestedAt') AS ingested_at,
       json_extract(parent.payload_json, '$.effectiveAt') AS effective_at,
       EXISTS (
         SELECT 1 FROM ${STORAGE_TABLES.evidence_span.table} span
         JOIN json_each(?) wanted ON wanted.value = span.id
         WHERE json_extract(span.payload_json, '$.sourceRecordId') = parent.id
       ) AS read_by_report
     FROM ${STORAGE_TABLES.source_record.table} parent
     WHERE json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'
     ORDER BY ingested_at, parent.id`,
    [JSON.stringify(readSpans)],
  );
  const documents = rows.flatMap(row => {
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (!title) return [];
    const document: Document = {
      id: String(row.id),
      title,
      ...(typeof row.ingested_at === 'string'
        ? { ingestedAt: row.ingested_at }
        : {}),
      ...(typeof row.effective_at === 'string'
        ? { effectiveAt: row.effective_at }
        : {}),
    };
    return [{ document, read: row.read_by_report === 1 }];
  });
  const unread = documents.filter(entry => !entry.read).map(e => e.document);
  if (!unread.length) return [];
  const created = time(report.createdAt);
  const later = unread.filter(document => time(document.ingestedAt) > created);
  const earlier = unread.filter(document => !later.includes(document));
  const window = report.window;
  const outside = window
    ? earlier.filter(document => {
        const exam = time(document.effectiveAt);
        return (
          !Number.isNaN(exam) &&
          (exam < time(window.fromInclusive) ||
            exam >= time(window.toExclusive))
        );
      })
    : [];
  // A report that read no document at all, for example one made before
  // documents were used, does not reflect any existing document.
  const notRead = documents.some(entry => entry.read)
    ? []
    : earlier.filter(document => !outside.includes(document));
  return [
    ...(later.length
      ? [
          t('medicalDocument.notice.importedLater', {
            documents: names(later),
          }),
        ]
      : []),
    ...(notRead.length
      ? [t('medicalDocument.notice.notRead', { documents: names(notRead) })]
      : []),
    ...(outside.length
      ? [
          t('medicalDocument.notice.outsidePeriod', {
            documents: names(outside),
          }),
        ]
      : []),
  ];
}
