interface DateSpan {
  readonly start: number;
  readonly end: number;
}

const joinedDates = /^\s*(?:(?:,\s*)?(?:과|와|및|하고|and)|,)\s*$/iu;
const sharedBefore = /\b(?:both|each(?:\s+of)?)\s+(?:on\s+)?$/iu;
const sharedTrailingDates = /\s+on\s+(?:both|each(?:\s+of)?)\s+$/iu;
const sharedAfter =
  /^\s*(?:,\s*|(?:에(?:서|는)?)\s*)?(?:(?:두\s*(?:날(?:짜)?|일자)\s*)?(?:모두|각각)|둘\s*다|(?:on\s+)?(?:both|each)(?:\s+(?:days|dates))?)(?=\s|[,;.]|$)/iu;
// A short noun/subject phrase can sit between the joined dates and their
// operator. Do not search past another proposition or across punctuation.
const koreanSharedSubject =
  /^\s*(?:의\s+)?(?:[가-힣]+\s+){0,3}?[가-힣]+[은는이가]\s+/u;
const sharedTail =
  /\b(?:on\s+both\s+(?:dates|days)|(?:on\s+)?each\s+(?:date|day)|on\s+each\s+of\s+the\s+(?:dates|days))\b/iu;
const combined =
  /(?:합산|합쳐|통틀어|합친|합계|종합|combined|in total|across)/iu;

const clauseBreak = /[;；:]|(?<!\d)[,，]|[,，](?!\d)/u;
const otherScope =
  /(?:(?:마지막|최근|나중|첫째|둘째)\s*(?:날|일(?:자)?)|아니(?:라|라고|었)|\b(?:only|never|not|but|(?:earlier|later|first|second|last)\s+(?:day|date|reading))\b)/iu;
const koreanClauseLink = /(?:았|었|했|됐|였)(?:는데|으며|지만|고)/u;
const koreanMeasurement =
  /(?:(?:기록|측정)(?:(?:되었|됐|했)(?:습니다|어요|다|고|으며|음)|(?:되어|돼)\s*있(?:습니다|어요|다))|(?:나왔|확인되었)(?:습니다|어요|다|고|으며|음))(?=$|\s|[,.;])/u;
// A unit can touch a Korean ending. Match only a copula or equality directly
// attached to the measured expression, not a second sentence or noun phrase.
const unitBearingText = String.raw`[+\-−]?\d[\d.,]*(?:\s*\/\s*[+\-−]?\d[\d.,]*)?\s*[\p{L}°℃%]+(?:\s*\/\s*[\p{L}]+)?`;
const koreanMeasuredEquality = new RegExp(
  String.raw`^${unitBearingText}\s*(?:(?:이었|였)(?:습니다|어요|다|던|네요|군요|죠)|(?:입니다|이에요|예요)|인\s*기록을\s*(?:확인했|찾았|보았|봤)(?:습니다|어요|다)|로\s*(?:같았|동일했|일치했)(?:습니다|어요|다|던))(?=$|\s|[,.;])`,
  'u',
);
const completeAmount = new RegExp(`^${unitBearingText}$`, 'u');
const englishClauseLink = /\b(?:and|then)\b/iu;
const englishCopulaBeforeAmount = /\b(?:was|were)\s+(?:(?:exactly|at)\s+)?$/iu;
const englishDirectReading =
  /^(?:had|showed|recorded|measured|were\s+(?:recorded|measured)\s+at)\b/iu;
const englishMeasuredValue = /\b(?:was|were|showed|recorded|measured|had)\b/iu;

/** A shared quantity is read only from the clause the operator governs. A
 * separate review/presence clause cannot distribute a later-only measurement. */
function firstClause(text: string): string {
  // One delimiter can introduce the governing predicate after a date list.
  return text
    .replace(/^\s*[,，]\s*/u, '')
    .split(clauseBreak, 1)[0]!
    .trim();
}

function singleAmount(
  clause: string,
  numbers: (text: string) => ReadonlySet<string>,
) {
  if (combined.test(clause) || otherScope.test(clause)) return undefined;
  const amount = numbers(clause);
  if (amount.size !== 1) return undefined;
  // Reuse the validator's normalized amount/unit pair, not a bare number
  // that might be a date-list disambiguator or unrelated count.
  const [fact] = amount;
  return fact?.split('\u0000')[1] ? amount : undefined;
}

/** Require a bound shared operator and an affirmative measurement in the same
 * clause. Ambiguous clauses retain the ordinary per-date pairing rules. */
export function explicitlySharedDateAmount(
  phrase: string,
  dates: readonly DateSpan[],
  numbers: (text: string) => ReadonlySet<string>,
): ReadonlySet<string> | undefined {
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (!first || !last || dates.length < 2) return undefined;
  if (
    !dates
      .slice(1)
      .every((date, index) =>
        joinedDates.test(phrase.slice(dates[index]!.end, date.start)),
      )
  )
    return undefined;
  const before = phrase.slice(0, first.start);
  const after = phrase.slice(last.end);
  const subject = koreanSharedSubject.exec(after)?.[0];
  const directShared = sharedAfter.exec(after)?.[0];
  const subjectShared =
    subject &&
    !koreanClauseLink.test(subject) &&
    !otherScope.test(subject) &&
    !combined.test(subject)
      ? sharedAfter.exec(after.slice(subject.length))?.[0]
      : undefined;
  const scopedShared =
    directShared ?? (subjectShared && subject + subjectShared);
  const governed = firstClause(
    scopedShared ? after.slice(scopedShared.length) : after,
  );
  if (combined.test(governed) || otherScope.test(governed)) return undefined;

  if (scopedShared || sharedBefore.test(before)) {
    const firstDigit = governed.search(/\d/u);
    if (firstDigit >= 0) {
      const prefix = governed.slice(0, firstDigit);
      const quantitative = governed.slice(firstDigit);
      if (
        englishDirectReading.test(governed) ||
        (!englishClauseLink.test(prefix) &&
          englishCopulaBeforeAmount.test(prefix)) ||
        (!koreanClauseLink.test(prefix) &&
          (koreanMeasurement.test(quantitative) ||
            koreanMeasuredEquality.test(quantitative)))
      ) {
        const actual = singleAmount(governed, numbers);
        if (actual) return actual;
      }
    }
    // Korean can put the value immediately before the joined dates, followed
    // by the shared affirmative recording or equality predicate.
    if (directShared && !numbers(governed).size) {
      const prefix = before.split(clauseBreak).at(-1)?.trim() ?? '';
      const prefixDigit = prefix.search(/\d/u);
      const recorded =
        /^(?:기록|측정)/u.test(governed) &&
        koreanMeasurement.test(governed) &&
        /[가이로]$/u.test(prefix);
      const equal =
        prefixDigit >= 0 &&
        prefix.endsWith('로') &&
        !koreanClauseLink.test(prefix) &&
        koreanMeasuredEquality.test(`${prefix.slice(prefixDigit)} ${governed}`);
      if (recorded || equal) return singleAmount(prefix, numbers);
    }
    // A complete affirmative value can precede “on both” and its date list.
    // Do not carry the operator across intervening or subsequent predicates.
    const trailingDates = governed
      ? undefined
      : sharedTrailingDates.exec(before);
    if (trailingDates) {
      const reading =
        before
          .slice(0, trailingDates.index)
          .split(clauseBreak)
          .at(-1)
          ?.trim() ?? '';
      const readingDigit = reading.search(/\d/u);
      const prefix = reading.slice(0, readingDigit);
      if (
        readingDigit >= 0 &&
        !englishClauseLink.test(prefix) &&
        englishCopulaBeforeAmount.test(prefix) &&
        completeAmount.test(reading.slice(readingDigit))
      )
        return singleAmount(reading, numbers);
    }
  }

  const tail = sharedTail.exec(governed);
  if (!tail) return undefined;
  const preceding = governed.slice(0, tail.index).trim();
  const firstDigit = preceding.search(/\d/u);
  return firstDigit >= 0 &&
    englishMeasuredValue.test(preceding.slice(0, firstDigit)) &&
    !englishClauseLink.test(preceding.slice(0, firstDigit)) &&
    completeAmount.test(preceding.slice(firstDigit))
    ? singleAmount(preceding, numbers)
    : undefined;
}
