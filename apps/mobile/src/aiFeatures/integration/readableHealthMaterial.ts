import { formatHealthDurationReading } from '../../i18n/healthMeasurementDisplay';
import { deviceTimeZone } from '../../i18n/civilTime';
import {
  isFields,
  isPeriod,
  periodFields,
  readableMoment,
  readablePeriod,
  type Fields,
} from './readablePeriod';
import { compactRows } from '../../ragConversation/packedRows';
import { recordingRange } from './recordingTime';
import { stages } from './healthContextDisplay';
import {
  materialCodeWord,
  materialFieldWord,
  materialSourceLabel,
  materialUnitWord,
  withMaterialFieldWords,
} from './materialWords';

export { readableMoment };

/** What a person, a document or another app wrote. It is never reworded. */
const writtenByOthers = new Set([
  'description',
  'note',
  'notes',
  'text',
  'title',
  'name',
  'displayText',
  'medicationName',
  'nickname',
  'dosageInstruction',
  'summary',
  'reason',
  'question',
  'questionText',
  'rationale',
  'answer',
  'clinicLabel',
  'lines',
  'calendarTitle',
  'sourceName',
  'sourceRepresentation',
]);

const durationConcepts = new Set([
  'workout_duration',
  'sleep',
  'sleep_asleep',
  'HKCategoryTypeIdentifierSleepAnalysis',
]);

/** Fields that hold an amount in the unit of their series. */
const amountFields = new Set([
  'amount',
  'value',
  'mean',
  'sum',
  'latest',
  'minimum',
  'maximum',
  'minimumSample',
  'maximumSample',
  'difference',
  'previousMean',
  'recentMean',
  'meanOfRecordedDailyMeans',
  'meanRecordedDailySampleSum',
]);

interface Reading {
  readonly timeZone?: string;
  readonly concept?: string;
  readonly unit?: string;
}

/** A length of time in hours and minutes; a negative difference keeps its sign. */
export function readableMinutes(minutes: number): string {
  const text = formatHealthDurationReading('sleep', Math.abs(minutes), 'min');
  return text === undefined ? String(minutes) : (minutes < 0 ? '-' : '') + text;
}

function minutesPerUnit({ concept, unit }: Reading) {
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

function readableNumber(field: string, value: number, reading: Reading) {
  if (field === 'severity') return `${value}/10`;
  if (/(?:^m|M)inutes$/u.test(field)) return readableMinutes(value);
  if (/(?:^s|S)econds$/u.test(field)) return readableMinutes(value / 60);
  const scale = amountFields.has(field) ? minutesPerUnit(reading) : undefined;
  return scale === undefined ? value : readableMinutes(value * scale);
}

/** Rows of one kind. Each name stands once for all rows, and no row, value or
 * day is left out. */
const rowFields = new Set(['days', 'latest', 'medications', 'weeks']);

/** Each group of samples under the word for its context. */
function readableContexts(groups: readonly unknown[], reading: Reading) {
  return Object.fromEntries(
    groups
      .filter(isFields)
      .map(({ context, ...facts }) => [
        materialCodeWord('context', String(context)),
        readableObject(facts, reading),
      ]),
  );
}

/** A value with the day or the moment that belongs to it. */
function readablePair(source: Fields, field: string, reading: Reading) {
  const value = source[field];
  if (field === 'latest')
    return isFields(value) && Object.keys(value).join() === 'amount,occurredAt'
      ? ['amount', 'occurredAt'].map(name =>
          readableField(name, value[name], reading),
        )
      : undefined;
  const date = source[`${field}Date`];
  return typeof date === 'string'
    ? [readableField(field, value, reading), date]
    : undefined;
}

/** Stage totals name the stage, and the field that holds them names the unit. */
function readableStages(field: string, value: object) {
  return Object.fromEntries(
    Object.entries(value).map(([stage, amount]) => [
      Object.hasOwn(stages, stage) ? stages[stage]! : stage,
      typeof amount === 'number'
        ? readableMinutes(field === 'stages' ? amount / 60 : amount)
        : amount,
    ]),
  );
}

function readableRecordingSpan(value: object) {
  const { startMs, endMs } = value as { startMs?: unknown; endMs?: unknown };
  return typeof startMs === 'number' && typeof endMs === 'number'
    ? recordingRange(startMs, endMs)
    : value;
}

function readableField(
  field: string,
  value: unknown,
  reading: Reading,
): unknown {
  if (writtenByOthers.has(field)) return value;
  if (typeof value === 'string') {
    if (field === 'unit') return materialUnitWord(value, reading.concept);
    if (field === 'sourceLabel') return materialSourceLabel(value);
    return materialCodeWord(field, readableMoment(value, reading.timeZone));
  }
  if (typeof value === 'number') return readableNumber(field, value, reading);
  if (Array.isArray(value)) {
    if (field === 'activityContext') return readableContexts(value, reading);
    const rows = value.map(item => readableField(field, item, reading));
    return rowFields.has(field) ? compactRows(rows, true) : rows;
  }
  if (!isFields(value)) return value;
  // A table is already in words.
  if (Array.isArray(value.columns) && Array.isArray(value.rows)) return value;
  if (isPeriod(value)) return readablePeriod(value, reading.timeZone);
  if (field === 'doseHistory' && Array.isArray(value.records))
    return {
      ...value,
      records: compactRows(readableField('records', value.records, reading)),
    };
  if (field === 'audioRange') return readableRecordingSpan(value);
  if (field === 'stageMinutes' || field === 'stages')
    return readableStages(field, value);
  if (field === 'statisticSemantics' || field === 'sourceSemantics')
    return Object.fromEntries(
      Object.entries(value).map(([name, text]) => [
        materialFieldWord(name),
        typeof text === 'string'
          ? withMaterialFieldWords(text)
          : readableField(name, text, reading),
      ]),
    );
  return readableObject(
    value,
    // The unit of a dose is what its source recorded, whatever it is.
    field === 'dose'
      ? { timeZone: reading.timeZone }
      : field === 'sleep'
        ? { timeZone: reading.timeZone, concept: 'sleep', unit: 'min' }
        : reading,
  );
}

function readableObject(
  source: Fields,
  outer: Reading,
): Record<string, unknown> {
  const reading: Reading = {
    timeZone: outer.timeZone,
    concept:
      typeof source.concept === 'string' ? source.concept : outer.concept,
    unit: typeof source.unit === 'string' ? source.unit : outer.unit,
  };
  const result: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(source)) {
    if (value === undefined) continue;
    // The bounds of a period without a name of their own.
    if (field === 'fromInclusive') {
      result.period = readablePeriod(source, reading.timeZone);
      continue;
    }
    if (field.startsWith('to') && periodFields.has(field)) continue;
    // The text of a length of time already says hours and minutes.
    if (field === 'unit' && minutesPerUnit(reading) !== undefined) continue;
    // The day stands next to its value.
    if (field.endsWith('SampleDate') && typeof value === 'string') continue;
    result[materialFieldWord(field)] =
      readablePair(source, field, reading) ??
      readableField(field, value, reading);
    const held = isFields(value) && isPeriod(value) && value;
    if (held && typeof held.dataAvailableThrough === 'string')
      result.dataAvailableThrough = readableMoment(
        held.dataAvailableThrough,
        typeof held.timeZone === 'string' ? held.timeZone : reading.timeZone,
      );
  }
  return result;
}

/** Say the times, units, lengths of time and named fields of health material as
 * the app says them to a person, so that a model which repeats its material
 * repeats words the person knows. It does not know which model reads it. The
 * typed values stay with the evidence item for the checks of this app. */
export function readableHealthMaterial(
  material: Readonly<Record<string, unknown>>,
  timeZone: string = deviceTimeZone(),
): Record<string, unknown> {
  return readableObject(material, { timeZone });
}
