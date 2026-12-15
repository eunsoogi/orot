import type { TypedHeartRateCategory } from '../typedHeartRateEvidence';

export const HEALTH_CONTEXT_TOPICS = [
  'medications',
  'measurements',
  'activity',
  'sleep',
  'symptoms',
] as const;
export type HealthContextTopic = (typeof HEALTH_CONTEXT_TOPICS)[number];

/** Heart-rate categories a health-context period read can name (#1914).
 * Each is a separate measure: ordinary average is the mean of eligible
 * ordinary samples, resting and walking are distinct HealthKit estimates, and
 * workout heart rate needs a proven workout association. None substitutes
 * for another. Kept import-free so the Live descriptor generator can load it. */
export const HEALTH_CONTEXT_HEART_RATE_CATEGORIES = [
  'ordinary_average',
  'resting_heart_rate',
  'walking_heart_rate_average',
  'workout_heart_rate',
] as const;
export type HealthContextHeartRateCategory =
  (typeof HEALTH_CONTEXT_HEART_RATE_CATEGORIES)[number];

/** Longest heart-rate category period, in days of 86,400 seconds from the
 * start instant. A longer request is refused, never truncated. */
export const HEALTH_CONTEXT_HEART_RATE_MAX_DAYS = 31;

export interface HealthContextWindow {
  readonly fromInclusive: string;
  readonly toExclusive: string;
  readonly timeZone: string;
  /** One heart-rate category for a UTC period scope. The tool input names it
   * as `window.heartRate`; the stored scope keeps this persisted key. */
  readonly typedHeartRateCategory?: TypedHeartRateCategory;
  /** Optional ingestion cutoff for reproducible snapshots; occurrence time still selects the day. */
  readonly dataAvailableThrough?: string;
  readonly doseHistory?: {
    readonly medicationName?: string;
    readonly page: number;
    readonly pageSize: number;
  };
}

export interface HealthDoseHistory {
  readonly records: readonly {
    readonly medicationName: string | null;
    readonly effectiveAt: string;
    readonly eventKind: string;
    readonly scheduledAt?: string;
    readonly observationStatus?: string;
    readonly scheduleType?: string;
    readonly dose?: { readonly amount?: number; readonly unit: string };
  }[];
  readonly hasMore: boolean;
}

export interface HealthContextDay {
  readonly date: string;
  readonly fromInclusive: string;
  readonly toExclusive: string;
  /** A partial day remains visible and must not be compared as a completed sensor day. */
  readonly partial: boolean;
}

export interface HeartRateActivityGroup {
  readonly context:
    'workout_overlap' | 'no_recorded_workout_overlap' | 'unknown';
  readonly samples: number;
  readonly minimum: number;
  readonly maximum: number;
}

/** Only these exact canonical single-sample selectors admit source row IDs. */
export type HealthPatternQuantitySelector =
  | Readonly<{ concept: 'body_mass'; unit: 'kg'; capture?: true }>
  | Readonly<{
      concept: 'blood pressure systolic' | 'blood pressure diastolic';
      unit: 'mmHg';
      capture?: true;
    }>;

export interface HealthQuantityDay {
  readonly date: string;
  readonly samples: number;
  readonly minimum: number;
  readonly maximum: number;
  readonly mean: number;
  readonly sum: number;
  readonly latest: number;
  readonly firstAt: string;
  readonly lastAt: string;
  readonly activityContext?: readonly HeartRateActivityGroup[];
  /** Internal selected-pattern provenance; never emitted by the generic reader. */
  readonly selectedSingleRecord?: import('@orot/domain').HealthObservation;
}

export interface HealthQuantitySeries {
  readonly concept: string;
  readonly unit: string;
  /** Separate sensors stay separate: adding overlapping phone/watch samples is not a merged daily total. */
  readonly source: string;
  readonly days: readonly HealthQuantityDay[];
}

export interface HealthMedicationProfile {
  readonly identity: string;
  readonly name: string;
  readonly source:
    | 'healthkit_registration'
    | 'current_user_confirmation'
    | 'prescription_record';
  readonly scheduleRegistered?: boolean;
  readonly dosageInstruction?: string;
  readonly assertedAt?: string;
  readonly archived?: boolean;
  readonly taken: number;
  readonly skipped: number;
  readonly otherDoseRecords: number;
  readonly daysWithDoseRecords: number;
  readonly firstDoseAt?: string;
  readonly lastDoseAt?: string;
}

export interface HealthSleepDay {
  readonly date: string;
  /** Union of asleep intervals, excluding awake and in-bed intervals; never the sum of overlapping stages. */
  readonly asleepSeconds: number;
  readonly stages: Readonly<Record<string, number>>;
  readonly overlappingStageSeconds: number;
  readonly sampleCount: number;
}

export interface HealthContextReport {
  readonly window: HealthContextWindow;
  readonly days: readonly HealthContextDay[];
  readonly quantities: readonly HealthQuantitySeries[];
  readonly medications: readonly HealthMedicationProfile[];
  /** Typed tool facts and exact local membership are separate from generic quantities. */
  readonly typedHeartRate?: {
    readonly category: TypedHeartRateCategory;
    readonly unit: 'BPM';
    readonly meanBpm: number;
    readonly sampleCount: number;
    readonly membershipRevision: string;
  };
  readonly doseHistory?: HealthDoseHistory;
  readonly sleep: readonly HealthSleepDay[];
  readonly symptoms: {
    readonly entryCount: number;
    readonly recordedDays: number;
    readonly latest: readonly {
      readonly effectiveAt: string;
      readonly description: string;
      readonly severity?: number;
    }[];
  };
  readonly limitations: readonly string[];
  /** Internal generation fences never appear in provider prompts or evidence display. */
  readonly mutationGeneration: number;
  readonly deletionGeneration: number;
}
