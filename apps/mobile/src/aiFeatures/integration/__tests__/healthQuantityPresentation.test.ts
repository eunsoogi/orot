import { projectHealthContext } from '../../../healthEvidence/healthContext/projection';
import type { HealthContextReport } from '../../../healthEvidence/healthContext/types';
import { t } from '../../../i18n';
import { presentHealthQuantities } from '../healthQuantityPresentation';

const amount = 72;
const unit = 'count/min';

function latestRow(occurredAt: string | null, timeZone: string) {
  const window = {
    fromInclusive: '2035-01-01T00:00:00Z',
    toExclusive: '2036-01-01T00:00:00Z',
    timeZone,
  };
  const report: HealthContextReport = {
    window,
    days: [],
    quantities: [
      {
        concept: 'heart_rate',
        unit,
        source: 'synthetic-sensor',
        days:
          occurredAt === null
            ? []
            : [
                {
                  date: '2035-02-28',
                  samples: 1,
                  minimum: amount,
                  maximum: amount,
                  mean: amount,
                  sum: amount,
                  latest: amount,
                  firstAt: occurredAt,
                  lastAt: occurredAt,
                },
              ],
      },
    ],
    medications: [],
    sleep: [],
    symptoms: { entryCount: 0, recordedDays: 0, latest: [] },
    limitations: [],
    mutationGeneration: 1,
    deletionGeneration: 0,
  };
  return presentHealthQuantities(projectHealthContext(report), {
    kind: 'health_context_period',
    version: 1,
    topic: 'measurements',
    window,
  })[0]?.rows.find(
    row => row.label === t('healthContextCopy.latestMeasurement'),
  );
}

test.each([
  ['2035-02-28T14:59:59Z', 'Asia/Seoul'],
  ['2035-02-28T15:00:00Z', 'Asia/Seoul'],
  ['2035-02-28T15:00:00Z', 'America/Los_Angeles'],
  ['2035-03-11T06:59:59Z', 'America/New_York'],
  ['2035-03-11T07:00:00Z', 'America/New_York'],
  ['2035-02-28T15:00:00Z', 'UTC'],
  ['invalid', 'Asia/Seoul'],
])(
  'retains the original combined Korean date and time output (%s, %s)',
  (occurredAt, timeZone) => {
    // Use Date's combined formatting as the original behavior, including seconds and invalid dates.
    const previous = new Date(occurredAt).toLocaleString('ko-KR', { timeZone });
    expect(latestRow(occurredAt, timeZone)).toEqual({
      label: t('healthContextCopy.latestMeasurement'),
      value: `${amount} ${unit} · ${previous}`,
    });
  },
);

test('still omits the latest row when the projected series has no sample', () => {
  expect(latestRow(null, 'Asia/Seoul')).toBeUndefined();
});
