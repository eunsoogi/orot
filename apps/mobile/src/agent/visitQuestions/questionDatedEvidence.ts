import {
  dayFormatter,
  dateKey,
  dayStart,
} from '../../healthEvidence/healthContext/calendarDate';
import type { VisitQuestionEvidenceItem } from './taskContract';
import { dateMentions, datesMatch, type DateFact } from './questionFactDates';
import { periodQuestionQuantityFacts } from './periodQuestionFacts';
import { explicitlySharedDateAmount } from './questionSharedDateClaims';
import { asQuestionObject } from './questionShape';
import { latestObservedVisitDate } from './questionLatestDatedEvidence';
type Numbers = (text: string) => ReadonlySet<string>;
export type DatedEvidenceOwner = (
  item: VisitQuestionEvidenceItem,
) => Pick<VisitQuestionEvidenceItem, 'locator' | 'effectiveTime'> | undefined;
type Atom = {
  date: DateFact;
  numbers: ReadonlySet<string>;
  monthAverage?: true;
};
function claimedAtom(
  date: DateFact,
  phrase: string,
  known: ReadonlySet<string>,
): Atom {
  return {
    date,
    numbers: known,
    ...(date.day === undefined && /평균/u.test(phrase)
      ? { monthAverage: true }
      : {}),
  };
}
const sentences = (text: string) => text.split(/[?!。！？\n\r]|\.(?!\d)/u);
const appointmentPhrase =
  /^\s*(?:(?:에|의)\s*)?(?:예정된\s*)?(?:진료|외래|예약)(?:에서|에는|에|까지|\s*때)/u;

function numericClauses(
  text: string,
  numbers: Numbers,
  appointment?: DateFact,
  mode: 'literal-source' | 'claim' = 'literal-source',
) {
  const atoms: Atom[] = [];
  let ambiguous = false;
  for (const phrase of sentences(text)) {
    const dates = dateMentions(phrase).filter(
      date =>
        !(
          appointment &&
          datesMatch(date, appointment) &&
          appointmentPhrase.test(phrase.slice(date.end))
        ),
    );
    if (!dates.length) continue;
    if (dates.length === 1) {
      const read = numbers(phrase);
      if (read.size) atoms.push(claimedAtom(dates[0]!, phrase, read));
      continue;
    }
    const shared =
      mode === 'claim'
        ? explicitlySharedDateAmount(phrase, dates, numbers)
        : undefined;
    if (shared) {
      atoms.push(...dates.map(date => claimedAtom(date, phrase, shared)));
      continue;
    }
    // An explicit comparison can name each date before or after its amount,
    // but do not guess a mixed ordering or attach unmatched quantities.
    if (numbers(phrase.slice(0, dates[0]!.start)).size) {
      const reversed = dates.map((date, index) => {
        const interval = phrase.slice(dates[index - 1]?.end ?? 0, date.start);
        return claimedAtom(date, interval, numbers(interval));
      });
      if (
        numbers(phrase.slice(dates[dates.length - 1]!.end)).size ||
        reversed.some(entry => !entry.numbers.size)
      )
        ambiguous = true;
      else atoms.push(...reversed);
      continue;
    }
    for (const [index, date] of dates.entries()) {
      const interval = phrase.slice(date.start, dates[index + 1]?.start);
      const read = numbers(interval);
      if (read.size) atoms.push(claimedAtom(date, interval, read));
    }
  }
  return { atoms, ambiguous };
}

function objectRows(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap<Record<string, unknown>>(item => {
    const row = asQuestionObject(item);
    return row ? [row] : [];
  });
}

/** Only a full calendar month can prove a named monthly average. Scope metadata
 * and day-level values never acquire aggregate or observation authority. */
function monthAverages(
  payload: Record<string, unknown>,
  numbers: Numbers,
): Atom[] {
  const period = asQuestionObject(payload.period);
  if (
    typeof period?.fromInclusive !== 'string' ||
    typeof period.toExclusive !== 'string' ||
    typeof period.timeZone !== 'string'
  )
    return [];
  const from = Date.parse(period.fromInclusive);
  const to = Date.parse(period.toExclusive);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return [];
  const formatter = dayFormatter(period.timeZone);
  const firstDay = dateKey(formatter, from);
  const [date] = dateMentions(firstDay);
  if (date?.year === undefined || date.day !== 1) return [];
  const nextMonth = new Date(Date.UTC(date.year, date.month, 1))
    .toISOString()
    .split('T')[0]!;
  if (
    dayStart(firstDay, formatter) !== from ||
    dayStart(nextMonth, formatter) !== to
  )
    return [];
  const means = {
    quantities: objectRows(payload.quantities).map(series => ({
      unit: series.unit,
      meanOfRecordedDailyMeans: series.meanOfRecordedDailyMeans,
      meanRecordedDailySampleSum: series.meanRecordedDailySampleSum,
    })),
    sleep: {
      meanRecordedDailyMinutes: asQuestionObject(payload.sleep)
        ?.meanRecordedDailyMinutes,
    },
  };
  const known = new Set<string>();
  for (const { amount, unit } of periodQuestionQuantityFacts(means))
    for (const fact of numbers(`${amount} ${unit}`)) known.add(fact);
  return known.size
    ? [
        {
          date: { ...date, day: undefined },
          numbers: known,
          monthAverage: true,
        },
      ]
    : [];
}

/** A health period is not itself one dated observation. Only its actual daily
 * cells may bind a value to a day. Week totals, metadata and samples from
 * another day cannot stand in for a daily value. */
function periodAtoms(content: string, numbers: Numbers): Atom[] {
  try {
    const payload = asQuestionObject(
      JSON.parse(content.slice('health_context: '.length)),
    );
    if (!payload) return [];
    const bind = (
      row: Record<string, unknown>,
      projection: unknown,
    ): Atom[] => {
      if (typeof row.date !== 'string') return [];
      const [date] = dateMentions(row.date);
      if (!date || date.day === undefined) return [];
      const known = new Set<string>();
      for (const { amount, unit } of periodQuestionQuantityFacts(projection))
        for (const fact of numbers(`${amount} ${unit}`)) known.add(fact);
      return known.size ? [{ date, numbers: known }] : [];
    };
    return [
      ...monthAverages(payload, numbers),
      ...objectRows(payload.quantities).flatMap(series => [
        ...latestObservedVisitDate(payload.period, series, numbers),
        ...objectRows(series.days).flatMap(day =>
          bind(day, { quantities: [{ unit: series.unit, days: [day] }] }),
        ),
      ]),
      ...objectRows(asQuestionObject(payload.sleep)?.days).flatMap(day =>
        bind(day, { sleep: { days: [day] } }),
      ),
    ];
  } catch {
    return [];
  }
}

function sourceAtoms(
  item: VisitQuestionEvidenceItem,
  numbers: Numbers,
  owner?: DatedEvidenceOwner,
) {
  // The synthetic model alias deliberately hides the original locator. Only
  // the live request's exact alias map can certify its source class; this
  // never supplies extra content or a new date to the model or validator.
  const original = owner?.(item) ?? item;
  const locator = asQuestionObject(original.locator);
  if (item.content.startsWith('health_context: '))
    return item.sourceKind === 'personal_record' &&
      (locator?.kind === 'health_context_period' ||
        // Cold saved-period readers hand back an app-owned local registry alias.
        locator?.kind === 'local-evidence')
      ? periodAtoms(item.content, numbers)
      : [];
  if (
    item.sourceKind === 'personal_record' &&
    original.effectiveTime === item.effectiveTime &&
    (locator?.kind === 'structured_record' || locator?.kind === 'local_record')
  ) {
    const [effective] = dateMentions(item.effectiveTime ?? '');
    const contentDates = dateMentions(item.content);
    if (
      effective?.day !== undefined &&
      contentDates.every(date => datesMatch(date, effective))
    )
      return [{ date: effective, numbers: numbers(item.content) }];
  }
  // A claim pattern may demand proof from several dates, but it must never
  // grant extra authority to free-text sources instead of a literal date pair.
  return numericClauses(item.content, numbers).atoms;
}

export function boundDatedQuestionFacts(
  text: string,
  evidence: readonly VisitQuestionEvidenceItem[],
  numbers: Numbers,
  appointmentDate?: string,
  owner?: DatedEvidenceOwner,
): readonly DateFact[] | undefined {
  const [appointment] = dateMentions(appointmentDate ?? '');
  const claimed = numericClauses(text, numbers, appointment, 'claim');
  if (claimed.ambiguous) return;
  if (!claimed.atoms.length) return [];
  const available = evidence.flatMap(item => sourceAtoms(item, numbers, owner));
  const matched = claimed.atoms.map(claim =>
    available.find(
      source =>
        claim.monthAverage === source.monthAverage &&
        datesMatch(claim.date, source.date) &&
        [...claim.numbers].every(fact => source.numbers.has(fact)),
    ),
  );
  return matched.every(source => source !== undefined)
    ? matched.map(source => source.date)
    : undefined;
}
