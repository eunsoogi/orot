import { formatDateTime } from '../../i18n';
import { formatHealthDurationReading } from '../../i18n/healthMeasurementDisplay';
import { deviceTimeZone } from '../../i18n/civilTime';
import { visibleValue } from './evidenceSourceValues';
import { recordingRange } from './recordingTime';
import { stages } from './healthContextDisplay';
import {
  materialCodeWord,
  materialFieldWord,
  materialRangeWord,
  materialUnitWord,
  withMaterialFieldWords,
} from './materialWords';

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
  'difference',
  'previousMean',
  'recentMean',
  'meanOfRecordedDailyMeans',
  'meanRecordedDailySampleSum',
]);

const rangeFields = [
  ['minimumSample', 'maximumSample'],
  ['minimum', 'maximum'],
] as const;

interface Reading {
  readonly timeZone?: string;
  readonly concept?: string;
  readonly unit?: string;
}

const instant =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/u;

/** One moment as the app shows it. A calendar day and any other text stay. */
export function readableMoment(value: string, timeZone = deviceTimeZone()) {
  return instant.test(value) && Number.isFinite(Date.parse(value))
    ? formatDateTime(new Date(value), timeZone)
    : value;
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

/** One amount with its unit in words, or the length of time it says. */
export function readableAmount(amount: number, unit: string, concept: string) {
  const scale = minutesPerUnit({ concept, unit });
  return scale === undefined
    ? `${amount} ${materialUnitWord(unit, concept)}`
    : readableMinutes(amount * scale);
}

function readableNumber(field: string, value: number, reading: Reading) {
  if (field === 'severity') return `${value}/10`;
  if (/(?:^m|M)inutes$/u.test(field)) return readableMinutes(value);
  if (/(?:^s|S)econds$/u.test(field)) return readableMinutes(value / 60);
  const scale = amountFields.has(field) ? minutesPerUnit(reading) : undefined;
  return scale === undefined ? value : readableMinutes(value * scale);
}

function readableRange(low: unknown, high: unknown, reading: Reading) {
  if (typeof low !== 'number' || typeof high !== 'number') return null;
  const scale = minutesPerUnit(reading);
  const [from, to] = [low, high].map(value =>
    scale === undefined ? value : readableMinutes(value * scale),
  );
  return from === to ? from : `${from}~${to}`;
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

/** `system:origin:group_1`; the group only tells two sources apart. */
function readableSourceLabel(label: string) {
  const [system, origin, ...group] = label.split(':');
  return [
    materialCodeWord('system', system ?? ''),
    ...(origin === undefined ? [] : [materialCodeWord('origin', origin)]),
    ...group,
  ].join(':');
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
    if (field === 'sourceLabel') return readableSourceLabel(value);
    return materialCodeWord(field, readableMoment(value, reading.timeZone));
  }
  if (typeof value === 'number') return readableNumber(field, value, reading);
  if (typeof value === 'boolean')
    return materialFieldWord(field) === field ? value : visibleValue(value);
  if (Array.isArray(value))
    return value.map(item => readableField(field, item, reading));
  if (!value || typeof value !== 'object') return value;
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
    value as Record<string, unknown>,
    // The unit of a dose is what its source recorded, whatever it is.
    field === 'dose'
      ? { timeZone: reading.timeZone }
      : field === 'sleep'
        ? { timeZone: reading.timeZone, concept: 'sleep', unit: 'min' }
        : reading,
  );
}

function readableObject(
  source: Readonly<Record<string, unknown>>,
  outer: Reading,
): Record<string, unknown> {
  const reading: Reading = {
    timeZone: outer.timeZone,
    concept:
      typeof source.concept === 'string' ? source.concept : outer.concept,
    unit: typeof source.unit === 'string' ? source.unit : outer.unit,
  };
  const result: Record<string, unknown> = {};
  const put = (field: string, word: string, value: unknown) => {
    // Two stored fields never share one word in the same place.
    result[Object.hasOwn(result, word) ? field : word] = value;
  };
  for (const [field, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const pair = rangeFields.find(names => names.includes(field as never));
    if (pair && pair.every(name => Object.hasOwn(source, name))) {
      if (field === pair[0])
        put(
          field,
          materialRangeWord,
          readableRange(source[pair[0]], source[pair[1]], reading),
        );
      continue;
    }
    // The text of a length of time already says hours and minutes.
    if (field === 'unit' && minutesPerUnit(reading) !== undefined) continue;
    // Only a single latest measurement has this word, not a list of entries.
    const word =
      field === 'latest' && Array.isArray(value)
        ? field
        : materialFieldWord(field);
    put(field, word, readableField(field, value, reading));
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
