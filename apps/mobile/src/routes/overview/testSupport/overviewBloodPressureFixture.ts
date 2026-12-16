import { healthContextDays } from '../../../healthEvidence/healthContext/window';
import type { OverviewChartHealthContext } from '../../../healthEvidence/healthContext/healthContextReport';
import type { OverviewBloodPressureComponent } from '../overviewBloodPressure';

/** Synthetic values only. Fourteen complete UTC days and a partial today. */
export const bloodPressureWindow = {
  fromInclusive: '2026-12-01T00:00:00Z',
  toExclusive: '2026-12-15T12:00:00Z',
  timeZone: 'UTC',
};

export const bloodPressureReport: OverviewChartHealthContext = {
  window: bloodPressureWindow,
  days: healthContextDays(bloodPressureWindow),
  quantities: [],
  sleep: [],
  limitations: [],
};

let next = 0;

/** One HealthKit correlation. `correlation: null` imports each component on
 * its own (no shared ID); `only` keeps one side. */
export function syntheticPressure(
  at: string,
  systolic: number,
  diastolic: number,
  options: {
    readonly sensor?: string;
    readonly identifier?: string | null;
    readonly unit?: string;
    readonly correlation?: string | null;
    readonly only?: 'systolic' | 'diastolic';
    readonly concept?: 'spaced' | 'underscored';
  } = {},
): OverviewBloodPressureComponent[] {
  next += 1;
  const correlation =
    options.correlation === undefined
      ? `correlation-${next}`
      : options.correlation;
  const separator = options.concept === 'underscored' ? '_' : ' ';
  const component = (kind: 'systolic' | 'diastolic', amount: number) => ({
    id: `${kind}-${next}`,
    concept: ['blood', 'pressure', kind].join(separator),
    effectiveAt: at,
    amount,
    unit: options.unit ?? 'mmHg',
    provenance: {
      sourceRecordIds: correlation
        ? [correlation, `${kind}-sample-${next}`]
        : [`${kind}-sample-${next}`],
    },
    sensor: options.sensor ?? 'com.example.cuff:Cuff1',
    identifier:
      options.identifier === undefined
        ? 'com.example.cuff'
        : options.identifier,
    name: 'Synthetic Cuff',
  });
  return [
    ...(options.only === 'diastolic' ? [] : [component('systolic', systolic)]),
    ...(options.only === 'systolic' ? [] : [component('diastolic', diastolic)]),
  ];
}
