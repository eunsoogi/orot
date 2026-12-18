import type { EvidenceItem } from '@orot/agent-runtime';
import {
  parseMedicalDocumentExcerpt,
  type MedicalDocumentExcerpt,
} from '../healthEvidence/medicalDocumentExcerpt';
import { isObject } from './taskHistory';

type OwnsDocument = (item: EvidenceItem) => boolean;
export const unsupportedConsultedExamDate =
  'The report stated an unconfirmed document exam date.';

export const consultedDocumentDateGuidance =
  ' For an imported document, use its title, exact recorded values and user-confirmed exam date only. Otherwise say the exam date is unconfirmed and keep it separate from dated trends. Printing, capture or import dates are not exam dates.';

/** Project only the canonical clinical metadata and exact excerpt lines. Do
 * not confuse an outer import timestamp for a clinical measurement; the
 * original source record, locator, dates, and wording remain openable. */
export function consultedDocumentContent(item: EvidenceItem) {
  const document = parseMedicalDocumentExcerpt(item.content);
  if (!document) return;
  return (
    'medical_document: ' +
    JSON.stringify({
      ...document,
      examDateStatus: document.examDate === null ? 'unknown' : 'user_confirmed',
    })
  );
}

const fullDate = String.raw`(\d{4})\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})(?!\d)\s*(?:일)?`;

// Restrict this gate to affirmative exam attribution, not every date in a
// report. A recorded observation date or a disclaimer about print dates does
// not prove an exam took place, but must not invalidate the rest of the report.
const directDateRole = String.raw`(?:검진|검사)(?:(?:\s*(?:시행|실시|진행))?\s*일(?:자)?|(?:을|를)?\s*(?:(?:받은|시행한|실시한|진행한)\s*)?(?:날짜|날))`;
const performedExam = String.raw`(?:(?:시행|실시|진행)(?:되었|됐|했|하였)|받았|치렀)(?:어요|습니다|다)`;
const examDateAssertions = [
  new RegExp(
    String.raw`${directDateRole}\s*[:：은는이가]?\s*${fullDate}`,
    'gu',
  ),
  new RegExp(
    String.raw`(?:검진|검사)(?:은|는|이|가|을|를)?\s*${fullDate}(?:에)?\s*${performedExam}`,
    'gu',
  ),
  new RegExp(
    String.raw`${fullDate}(?:에)?\s*(?:건강\s*)?(?:검진|검사)(?:을|를|이|가)?\s*${performedExam}`,
    'gu',
  ),
];

// Negation modifies the role asserted immediately around this date. Never
// borrow a later sentence's uncertainty to excuse a preceding false claim.
const deniesExamDate =
  /^\s*(?:으로|으로서|로|이라고|라고|은|는|이|가|인지)?\s*(?:아니|미확인|불명|불확실|알\s*수\s*없|확인\s*불가|(?:(?:확인|확정|기록)(?:된|한)\s*(?:것|사실)(?:이|은)?\s*(?:아니|없))|(?:(?:확인|확정|기록)(?:되지|할\s*수)\s*(?:않|없)))/u;

/**
 * An occurrence inside a longer exact current title is not a reference to the
 * shorter document. Keep other independent occurrences, including equally
 * spelled titles whose actual source identities differ.
 */
function exactTitleOccurrences(
  text: string,
  documents: readonly MedicalDocumentExcerpt[],
) {
  const matches = documents.flatMap(document => {
    const title = document.title;
    if (!title) return [];
    const hits: {
      document: MedicalDocumentExcerpt;
      start: number;
      end: number;
    }[] = [];
    for (
      let start = text.indexOf(title);
      start >= 0;
      start = text.indexOf(title, start + 1)
    )
      hits.push({ document, start, end: start + title.length });
    return hits;
  });
  return matches.filter(
    hit =>
      !matches.some(
        candidate =>
          candidate.start <= hit.start &&
          candidate.end >= hit.end &&
          candidate.end - candidate.start > hit.end - hit.start,
      ),
  );
}

/** Use the closest preceding title in the same clause. An ambiguous date
 * cannot be 'confirmed' by a different document appearing on the same line. */
function examDocumentsForClaim(
  documents: readonly MedicalDocumentExcerpt[],
  before: string,
  after: string,
) {
  const boundaries = /[?!。;]|\.(?=\s|$)/u;
  const localPrefix = before.split(boundaries).at(-1) ?? '';
  const preceding = exactTitleOccurrences(localPrefix, documents);
  if (preceding.length) {
    // Preserve collectively attributed claims rather than selecting just the
    // last document in “A, B 모두”; both dates must have been confirmed.
    const collective = /(?:모두|둘\s*다(?:의)?)\s*$/u.test(localPrefix);
    const closest = Math.max(...preceding.map(hit => hit.start));
    return preceding
      .filter(hit => collective || hit.start === closest)
      .map(hit => hit.document);
  }
  const localSuffix = after.split(boundaries, 1)[0] ?? '';
  const named = exactTitleOccurrences(localSuffix, documents).map(
    hit => hit.document,
  );
  return named.length ? named : documents;
}

/** Before accepting or storing guided prose, reject a concrete document exam
 * date assertion without that source's confirmed date. Scope and tool receipt
 * identities are unaffected, and unrelated dated health observations pass. */
export function statesUnconfirmedConsultedExamDate(
  value: unknown,
  items: readonly EvidenceItem[],
  ownsDocument?: OwnsDocument,
) {
  if (!ownsDocument || !isObject(value) || value.answerKind !== 'grounded')
    return false;
  if (!isObject(value.answer)) return false;
  const documents = items.flatMap(item => {
    const document =
      ownsDocument(item) && parseMedicalDocumentExcerpt(item.content);
    return document ? [document] : [];
  });
  if (!documents.length) return false;
  return Object.values(value.answer).some(field => {
    if (typeof field !== 'string') return false;
    return field.split(/\r?\n/u).some(line => {
      return examDateAssertions.some(pattern =>
        [...line.matchAll(pattern)].some(match => {
          const [matched, year, month, day] = match;
          if (!year || !month || !day) return false;
          const at = match.index ?? 0;
          const tail = line.slice(at + matched.length);
          if (deniesExamDate.test(tail)) return false;
          const claimed = [
            year,
            month.padStart(2, '0'),
            day.padStart(2, '0'),
          ].join('-');
          return !examDocumentsForClaim(
            documents,
            line.slice(0, at),
            tail,
          ).every(document => document.examDate === claimed);
        }),
      );
    });
  });
}
