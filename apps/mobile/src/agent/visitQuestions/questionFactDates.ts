export interface DateFact {
  readonly year?: number;
  readonly month: number;
  readonly day?: number;
}

interface DateMention extends DateFact {
  readonly start: number;
  readonly end: number;
}

// A month/day is a date, not a dose or measurement; a bare day is numeric.
export const KOREAN_PARTIAL_DATE =
  /(?<!\d)(0?[1-9]|1[0-2])\s*월(?:\s*(0?[1-9]|[12]\d|3[01])\s*일)?/gu;

const fullPatterns = [
  /(?<!\d)((?:19|20)\d{2})[-/.](0?[1-9]|1[0-2])(?:[-/.](0?[1-9]|[12]\d|3[01]))?(?!\d)/gu,
  /(?<!\d)((?:19|20)\d{2})\s*년\s*(0?[1-9]|1[0-2])\s*월(?:\s*(0?[1-9]|[12]\d|3[01])\s*일)?/gu,
] as const;

export function dateMentions(text: string): DateMention[] {
  const full = fullPatterns.flatMap(pattern =>
    [...text.matchAll(pattern)].map(match => {
      const [part, year, month, day] = match;
      return {
        start: match.index,
        end: match.index + part.length,
        year: Number(year),
        month: Number(month),
        ...(day ? { day: Number(day) } : {}),
      };
    }),
  );
  const partial = [...text.matchAll(KOREAN_PARTIAL_DATE)]
    .filter(
      match =>
        !full.some(date => date.start <= match.index && date.end > match.index),
    )
    .map(match => {
      const [part, month, day] = match;
      return {
        start: match.index,
        end: match.index + part.length,
        month: Number(month),
        ...(day ? { day: Number(day) } : {}),
      };
    });
  return [...full, ...partial].sort((left, right) => left.start - right.start);
}

export const dateFacts = (text: string): DateFact[] => dateMentions(text);

/** Whether the text names a date that none of the sources holds. */
export function namesUnsupportedDate(text: string, sources: readonly string[]) {
  const supported = sources.flatMap(dateFacts);
  return dateFacts(text).some(
    claim => !supported.some(date => datesMatch(claim, date)),
  );
}

export function datesMatch(claim: DateFact, evidence: DateFact) {
  return (
    (claim.year === undefined || claim.year === evidence.year) &&
    claim.month === evidence.month &&
    (claim.day === undefined || claim.day === evidence.day)
  );
}
