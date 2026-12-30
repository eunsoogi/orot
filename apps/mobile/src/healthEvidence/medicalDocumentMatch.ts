import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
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
 * A word found in the excerpt text (for example a test name) admits the
 * document. A word found only in the title admits it only when no other
 * imported document's title contains it: a word shared by several file names,
 * such as `자료` in `자료-FIRST.pdf` and `자료-OTHER.pdf`, says nothing about
 * the topic, while a distinctive file-name word such as `FIRST` names one file.
 *
 * When the query names a document by its whole title (with or without its
 * file extension), only the named documents are admitted. A named title that
 * is part of a longer named title (`건강검진` inside `건강검진-재검`) is
 * dropped, so naming the longer file does not also pull in the shorter one.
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
  WHERE parent.id = json_extract(r.payload_json, '$.sourceRecordId')
    AND NOT (${recordMarkedDeleted('parent.id', "'source_record'")})), r.payload_json))`;

/** The sources whose title may name a document: one marked as deleted may not. */
const keptSources = `(SELECT s.id, s.payload_json FROM ${STORAGE_TABLES.source_record.table} s
  WHERE NOT (${recordMarkedDeleted('s.id', "'source_record'")}))`;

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

const MEDICAL_DOCUMENT_SOURCE = (alias: string) =>
  `json_extract(${alias}.payload_json, '$.sourceKind') = 'medical_document'`;

const lowerTitle = (alias: string) =>
  `lower(coalesce(json_extract(${alias}.payload_json, '$.title'), ''))`;

/**
 * One term's admission for the excerpt `r` of document `owner`: in the
 * excerpt text, or in the owner's title and no other document title.
 * Two distinct matching IDs suffice to disprove uniqueness for every owner;
 * this never limits matching excerpts or the number of returned documents.
 * The catalog membership is built once for the statement. Binds the term three times.
 */
function termAdmitsSql(sources: string): string {
  return `(instr(lower(coalesce(json_extract(r.payload_json, '$.text'), '')), ?) > 0
    OR owner.id IN (
      WITH matching_medical_titles AS MATERIALIZED (
        SELECT hit.id FROM ${sources} hit
        WHERE ${MEDICAL_DOCUMENT_SOURCE('hit')}
          AND instr(${lowerTitle('hit')}, ?) > 0
        LIMIT 2
      )
      SELECT candidate.id FROM ${sources} candidate
      WHERE instr(${lowerTitle('candidate')}, ?) > 0
        AND NOT EXISTS (
          SELECT 1 FROM matching_medical_titles hit WHERE hit.id <> candidate.id
        )
    ))`;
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
  const sources = keptSources;
  const owner = `FROM ${sources} owner
    WHERE owner.id = json_extract(r.payload_json, '$.sourceRecordId')`;
  const anyNamed = `EXISTS (SELECT 1 FROM ${sources} doc
    WHERE ${MEDICAL_DOCUMENT_SOURCE('doc')} AND ${namedTitleSql('doc')})`;
  const ownNamed = `coalesce(json_extract(r.payload_json, '$.sourceRecordId') IN (
    WITH titles AS MATERIALIZED (
      SELECT doc.id, ${titleStemSql('doc')} AS stem,
        ${MEDICAL_DOCUMENT_SOURCE('doc')} AS medical
      FROM ${sources} doc
    ), named AS MATERIALIZED (
      SELECT id, stem, medical FROM titles
      WHERE length(stem) >= ${MIN_NAMED_TITLE_LENGTH} AND instr(?, stem) > 0
    )
    SELECT own.id FROM named own
    WHERE NOT EXISTS (SELECT 1 FROM named longer
      WHERE longer.medical AND length(longer.stem) > length(own.stem)
        AND instr(longer.stem, own.stem) > 0)
  ), 0)`;
  const byTerms = admissionTerms.length
    ? `EXISTS (SELECT 1 ${owner} AND (${admissionTerms
        .map(() => termAdmitsSql(sources))
        .join(' OR ')}))`
    : '0';
  return {
    sql: `(CASE WHEN ${anyNamed} THEN ${ownNamed} ELSE ${byTerms} END)`,
    parameters: [
      named,
      named,
      ...admissionTerms.flatMap(term => [term, term, term]),
    ],
  };
}

/** A document title can change admission of another document, even if this
 * one supplied no excerpt. Use exactly the stock whole-title and term tests. */
export function medicalDocumentTitleDependency(
  query: string,
  terms: readonly string[],
) {
  const admissionTerms = medicalDocumentAdmissionTerms(terms);
  return {
    sql: `(${MEDICAL_DOCUMENT_SOURCE('r')} AND (${namedTitleSql('r')}${admissionTerms.map(() => ` OR instr(${lowerTitle('r')}, ?) > 0`).join('')}))`,
    parameters: [query.normalize('NFKC').toLowerCase(), ...admissionTerms],
  };
}
