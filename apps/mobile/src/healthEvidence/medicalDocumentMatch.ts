import { STORAGE_TABLES } from '@orot/storage';
import type { SqlValue } from '@orot/storage';

/**
 * Query matching for imported medical document excerpts.
 *
 * A document excerpt is matched only against its own text and the title the
 * user chose, never against the stored row's JSON (IDs, import and exam
 * timestamps, locators), so a date or ID fragment in the query cannot pull an
 * unrelated document into a feature's model input.
 *
 * Admission needs a query word with letters that is not just a file type:
 * number-only terms such as `2035` or `03` and words such as `pdf` would match
 * most documents. They still count toward ranking once a document is admitted.
 *
 * When the query names a document by its whole title (with or without its
 * file extension), only documents with a named title are admitted, so words
 * shared by several file names (for example `자료` in `자료-FIRST.pdf`) do not
 * pull in the other files.
 */
const FILE_TYPE_TERMS = new Set([
  'pdf',
  'jpg',
  'jpeg',
  'png',
  'heic',
  'heif',
  'gif',
  'tif',
  'tiff',
  'txt',
  'doc',
  'docx',
  'hwp',
  'm4a',
  'mp3',
  'wav',
]);

export function medicalDocumentAdmissionTerms(
  terms: readonly string[],
): string[] {
  return terms.filter(
    term => /\p{L}/u.test(term) && !FILE_TYPE_TERMS.has(term),
  );
}

/**
 * Lower-cased SQL text an evidence span (alias `r`) is matched against.
 * Medical document excerpts use their text plus the parent title; other spans
 * (for example recordings) keep their previous payload-plus-title text.
 */
export const EVIDENCE_SPAN_MATCH_TEXT = `lower(coalesce((SELECT CASE
    WHEN json_extract(parent.payload_json, '$.sourceKind') = 'medical_document'
    THEN coalesce(json_extract(r.payload_json, '$.text'), '')
    ELSE r.payload_json END
    || ' ' || coalesce(json_extract(parent.payload_json, '$.title'), '')
  FROM ${STORAGE_TABLES.source_record.table} parent
  WHERE parent.id = json_extract(r.payload_json, '$.sourceRecordId')), r.payload_json))`;

/** SQL that is 1 when any bound term occurs in `text`, else 0 (one `?` per term). */
export function anyTermMatchSql(text: string, count: number): string {
  if (!count) return '0';
  return `(SELECT CASE WHEN ${Array.from(
    { length: count },
    () => 'instr(folded.text, ?) > 0',
  ).join(
    ' OR ',
  )} THEN 1 ELSE 0 END FROM (SELECT ${text} AS text LIMIT 1) folded)`;
}

/** Shortest title (without extension) that may name a document in a query. */
const MIN_NAMED_TITLE_LENGTH = 4;

/** Lower-cased title of `alias` without a trailing file-type extension. */
function titleStemSql(alias: string): string {
  const title = `lower(coalesce(json_extract(${alias}.payload_json, '$.title'), ''))`;
  const cases = [...FILE_TYPE_TERMS]
    .map(
      extension =>
        `WHEN ${title} LIKE '%.${extension}' THEN substr(${title}, 1, length(${title}) - ${extension.length + 1})`,
    )
    .join(' ');
  return `(CASE ${cases} ELSE ${title} END)`;
}

/** 1 when the bound lower-cased query contains the whole title of `alias`. */
function namedTitleSql(alias: string): string {
  const stem = titleStemSql(alias);
  return `(length(${stem}) >= ${MIN_NAMED_TITLE_LENGTH} AND instr(?, ${stem}) > 0)`;
}

/**
 * SQL (for an evidence span aliased `r`) that is true when an imported
 * medical document excerpt may enter a feature for this query, with its
 * bound parameters in order.
 */
export function medicalDocumentAdmission(
  query: string,
  terms: readonly string[],
): { readonly sql: string; readonly parameters: readonly SqlValue[] } {
  const named = query.normalize('NFKC').toLowerCase();
  const admissionTerms = medicalDocumentAdmissionTerms(terms);
  const sources = STORAGE_TABLES.source_record.table;
  const anyNamed = `EXISTS (SELECT 1 FROM ${sources} doc
    WHERE json_extract(doc.payload_json, '$.sourceKind') = 'medical_document'
      AND ${namedTitleSql('doc')})`;
  const ownNamed = `EXISTS (SELECT 1 FROM ${sources} owner
    WHERE owner.id = json_extract(r.payload_json, '$.sourceRecordId')
      AND ${namedTitleSql('owner')})`;
  return {
    sql: `(CASE WHEN ${anyNamed} THEN ${ownNamed} ELSE ${anyTermMatchSql(
      EVIDENCE_SPAN_MATCH_TEXT,
      admissionTerms.length,
    )} > 0 END)`,
    parameters: [named, named, ...admissionTerms],
  };
}
