/** Record shapes of the synthetic latency fixture. They follow the HealthKit
 * importers and the user symptom form; every value is invented. */
export const SYNTHETIC_HEALTH_TIME_ZONE = 'America/New_York';
/** The last imported sample ends before this instant. The New York calendar
 * of every fixture size crosses the November daylight-saving change. */
export const SYNTHETIC_HEALTH_END_AT = '2026-11-20T17:00:00.000Z';
/** Ingestion time of every occurrence record: all of them are available to a
 * call at the end instant, as after a completed HealthKit sync. */
const INGESTED_AT = SYNTHETIC_HEALTH_END_AT;

/** Per-day counts besides one workout, one body mass and one six-interval night. */
export const SYNTHETIC_HEALTH_DENSITY = {
  heartRatePerDay: 500,
  stepsPerDay: 200,
  doseEventsPerDay: 2,
  medicationDefinitions: 3,
  symptomEveryDays: 3,
} as const;

export type SyntheticRecord = Record<string, unknown> & {
  readonly id: string;
  readonly ingestedAt: string;
};

export const iso = (ms: number) => new Date(ms).toISOString();

/** A linear congruential sequence; every product stays an exact double. */
export function seeded(seed: number) {
  let state = seed % 2 ** 32;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 2 ** 32;
    return state / 2 ** 32;
  };
}

const sensors = [
  {
    system: 'healthkit',
    sourceIdentifier: 'com.example.synthetic.watch',
    sourceName: 'Synthetic Watch',
    productType: 'Watch7,1',
  },
  {
    system: 'healthkit',
    sourceIdentifier: 'com.example.synthetic.phone',
    sourceName: 'Synthetic Phone',
    productType: 'iPhone17,1',
  },
] as const;

const provenance = (sensor: 0 | 1, sample: string) => ({
  origin: 'imported',
  sourceRecordIds: [sample],
  source: sensors[sensor],
});

/** One imported health observation over [start, stop] from one of two sensors. */
export function syntheticObservation(
  feature: string,
  sample: string,
  sensor: 0 | 1,
  start: number,
  stop: number,
  fields: Record<string, unknown>,
): SyntheticRecord {
  return {
    id: `healthkit:${feature}:${sample}`,
    effectiveAt: iso(start),
    endedAt: iso(stop),
    ingestedAt: INGESTED_AT,
    provenance: provenance(sensor, sample),
    reviewState: { status: 'unreviewed' },
    ...fields,
  };
}

export const syntheticQuantity = (
  concept: string,
  amount: number,
  unit: string,
) => ({
  observationKind: 'measurement',
  concept,
  value: {
    kind: 'quantity',
    amount,
    unit,
    sourceRepresentation: {
      status: 'unavailable',
      reason: 'healthkit_does_not_expose_original_display_unit',
    },
  },
});

/** HealthKit sleep stage codes: 0 in bed, 2 awake, 3 core, 4 deep, 5 REM. */
export const syntheticSleepStage = (stage: '0' | '2' | '3' | '4' | '5') => ({
  observationKind: 'other',
  concept: 'HKCategoryTypeIdentifierSleepAnalysis',
  value: { kind: 'text', text: stage },
});

/** A registration has no occurrence time; it became available at history start. */
export const syntheticMedication = (
  index: number,
  firstMs: number,
): SyntheticRecord => ({
  id: `healthkit:medication:synthetic-${index}`,
  ingestedAt: iso(firstMs),
  provenance: provenance(1, `medication-${index}`),
  reviewState: { status: 'unreviewed' },
  medicationConceptIdentifier: `synthetic-concept-${index}`,
  displayText: `Synthetic medication ${index + 1}`,
  generalForm: 'tablet',
  isArchived: false,
  hasSchedule: index !== 2,
});

export const syntheticDose = (
  day: number,
  index: number,
  atMs: number,
  taken: boolean,
): SyntheticRecord => ({
  id: `healthkit:dose:${day}-${index}`,
  effectiveAt: iso(atMs),
  ingestedAt: INGESTED_AT,
  provenance: provenance(1, `dose-${day}-${index}`),
  reviewState: { status: 'unreviewed' },
  eventKind: 'observed',
  medicationDefinitionId: `healthkit:medication:synthetic-${index}`,
  scheduledAt: iso(atMs - 600_000),
  observationStatus: taken ? 'taken' : 'skipped',
  scheduleType: 'scheduled',
  dose: { amount: 1, unit: 'tablet' },
});

/** A symptom entered in the app; it has no imported source. */
export const syntheticSymptom = (
  day: number,
  atMs: number,
): SyntheticRecord => ({
  id: `synthetic-symptom-${day}`,
  effectiveAt: iso(atMs),
  recordedAt: iso(atMs),
  ingestedAt: INGESTED_AT,
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  description: 'Synthetic headache',
  severity: day % 10,
  status: 'active',
});
