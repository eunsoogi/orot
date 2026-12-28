import { formatHealthDurationReading } from '../../i18n/healthMeasurementDisplay';
import { materialUnitWord } from './materialWords';

const durationConcepts = new Set([
  'workout_duration',
  'sleep',
  'sleep_asleep',
  'HKCategoryTypeIdentifierSleepAnalysis',
]);

/** A length of time in hours and minutes; a negative difference keeps its sign. */
export function readableMinutes(minutes: number): string {
  const text = formatHealthDurationReading('sleep', Math.abs(minutes), 'min');
  return text === undefined ? String(minutes) : (minutes < 0 ? '-' : '') + text;
}

/** The minutes of one unit when the series is a length of time. */
export function minutesPerUnit({
  concept,
  unit,
}: {
  readonly concept?: string;
  readonly unit?: string;
}) {
  if (!concept || !durationConcepts.has(concept)) return undefined;
  return unit === 'min' ? 1 : unit === 's' ? 1 / 60 : undefined;
}

/** One amount with its unit in words, or the length of time it says. `written`
 * is the number as its reader writes it. */
export function readableAmount(
  amount: number,
  unit: string,
  concept: string,
  written = String(amount),
) {
  const scale = minutesPerUnit({ concept, unit });
  return scale === undefined
    ? `${written} ${materialUnitWord(unit, concept)}`
    : readableMinutes(amount * scale);
}
