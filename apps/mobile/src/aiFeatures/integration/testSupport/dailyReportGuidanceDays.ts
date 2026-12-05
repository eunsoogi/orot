import {
  DoseEventSchema,
  HealthObservationSchema,
  type DoseEvent,
  type HealthObservation,
} from '@orot/domain';
import { calendarTestObservation } from './dailyReportCalendarTestFixture';
import { measurement, weightMeasurements } from './dailyReportSalienceFixtures';

/** Synthetic Daily Summary days that exercise each guidance role: a mixed day
 * with priorities, uncompared point metrics, a comparable metric without
 * history (a gap) and a sleep-only day. */
const pulse = (id: string, at: string, amount: number) =>
  measurement(id, at, 'heart_rate', amount, 'count/min');
const sleep = HealthObservationSchema.parse({
  ...calendarTestObservation,
  id: 'sleep-interval',
  concept: 'sleep',
  observationKind: 'other',
  effectiveAt: '2035-01-01T00:00:00Z',
  endedAt: '2035-01-01T04:12:00Z',
  recordedAt: '2035-01-01T04:12:00Z',
  ingestedAt: '2035-01-01T04:12:00Z',
  value: { kind: 'text', text: 'asleepCore' },
});
const dose = (id: string, observationStatus: 'skipped' | 'not_logged') =>
  DoseEventSchema.parse({
    id,
    eventKind: 'observed',
    medicationDefinitionId: 'test-medication',
    observationStatus,
    effectiveAt: '2035-01-01T06:00:00Z',
    ingestedAt: '2035-01-01T06:00:00Z',
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });

export const dailyReportGuidanceDays: Record<
  string,
  readonly (DoseEvent | HealthObservation)[]
> = {
  // Dose exception, a weight above its range, and a same-instant pulse conflict.
  mixed: [
    ...weightMeasurements(65),
    pulse('pulse-low', '2035-01-01T03:00:00Z', 100),
    pulse('pulse-high', '2035-01-01T03:00:00Z', 130),
    dose('missed-dose', 'skipped'),
    dose('unconfirmed-dose', 'not_logged'),
  ],
  // These point metrics are never compared, even with four prior same-source days.
  ...Object.fromEntries(
    (
      [
        ['heart_rate', 72, 'count/min'],
        ['body_temperature', 36.6, 'degC'],
        ['blood_glucose', 98, 'mg/dL'],
        ['oxygen_saturation', 97, '%'],
      ] as const
    ).map(([concept, amount, unit]) => [
      `uncompared:${concept}`,
      [
        '2035-01-01',
        '2034-12-28',
        '2034-12-29',
        '2034-12-30',
        '2034-12-31',
      ].map((date, index) =>
        measurement(
          `${concept}-${index}`,
          `${date}T03:00:00Z`,
          concept,
          amount,
          unit,
        ),
      ),
    ]),
  ),
  // Body mass is comparable, but no prior same-source days exist.
  comparableWithoutHistory: [
    measurement('weight-today', '2035-01-01T02:00:00Z', 'body_mass', 61, 'kg'),
  ],
  sleepOnly: [sleep],
};
