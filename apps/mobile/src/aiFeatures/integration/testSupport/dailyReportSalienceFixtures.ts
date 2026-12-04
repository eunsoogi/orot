import { HealthObservationSchema } from '@orot/domain';
import { calendarTestObservation } from './dailyReportCalendarTestFixture';

export function measurement(
  id: string,
  at: string,
  concept: string,
  amount: number,
  unit: string,
  endedAt?: string,
) {
  return HealthObservationSchema.parse({
    ...calendarTestObservation,
    id,
    effectiveAt: at,
    endedAt,
    recordedAt: at,
    ingestedAt: at,
    concept,
    ...(concept === 'heart_rate'
      ? {
          provenance: {
            origin: 'device_recorded',
            sourceRecordIds: [],
            source: {
              system: 'synthetic_sensor',
              sourceIdentifier: 'synthetic_source',
              sourceName: 'Synthetic wearable',
            },
          },
        }
      : {}),
    value: { kind: 'quantity', amount, unit },
  });
}

export function weightMeasurements(todayWeight: number | undefined) {
  if (todayWeight === undefined) return [];
  const records = [
    ['current-weight', '2035-01-01', todayWeight],
    ['weight-1', '2034-12-29', 60],
    ['weight-2', '2034-12-30', 62],
    ['weight-3', '2034-12-31', 64],
  ] as const;
  return records.map(([id, date, amount]) =>
    measurement(id, date + 'T02:00:00Z', 'body_mass', amount, 'kg'),
  );
}

export const intervalPulse = () =>
  measurement(
    'pulse-interval',
    '2035-01-01T07:00:00Z',
    'heart_rate',
    150,
    'count/min',
    '2035-01-01T08:00:00Z',
  );
