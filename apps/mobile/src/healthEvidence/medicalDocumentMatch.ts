import { STORAGE_TABLES } from '@orot/storage';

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
