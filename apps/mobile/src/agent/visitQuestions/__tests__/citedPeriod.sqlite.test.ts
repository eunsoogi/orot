import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { registerHealthContextEvidence } from '../../../aiFeatures/integration/healthContextEvidence';
import type { HealthContextScope } from '../../../healthEvidence/healthContext/scope';
import type { HealthContextTopic } from '../../../healthEvidence/healthContext/types';
import { currentCitedPeriod } from '../citedPeriod';
import { now } from '../testSupport/persistenceFixtures';
import {
  periodWindow,
  visitHealthFixture,
} from '../testSupport/healthContextFixture';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
const topics = [
  ...(['measurements', 'activity', 'sleep', 'symptoms'] as const),
  'medications',
] as const satisfies readonly HealthContextTopic[];
const kinds = {
  measurements: 'health_observation',
  activity: 'health_observation',
  sleep: 'health_observation',
  symptoms: 'symptom_entry',
  medications: 'dose_event',
} as const;

/** The record of October 1, which is also the first day of the period. */
async function firstDay(f: Fixture, topic: HealthContextTopic) {
  const [row] = await f.records.list(kinds[topic]);
  return row!;
}
const onThirdDay = (value: unknown) =>
  JSON.parse(JSON.stringify(value).replaceAll('2026-10-01T', '2026-10-03T'));

const named = (text: string, f: Fixture) => ({
  ...f.question,
  questionText: `${text} 기록을 다음 진료에서 어떻게 확인할까요?`,
});

describe.each(topics)('a cited period of %s', topic => {
  async function withNextRecord(run: (f: Fixture) => Promise<void>) {
    const f = await visitHealthFixture(topic);
    try {
      await f.records.put(kinds[topic], {
        ...onThirdDay(await firstDay(f, topic)),
        ...{ id: 'third-day', ingestedAt: now },
      } as never);
      await run(f);
    } finally {
      f.close();
    }
  }

  test('supports every day that has a record after a new row', () =>
    withNextRecord(async f => {
      for (const text of ['10월 1일', '10월 3일', '2026년 10월']) {
        const { refused } = await f.save({ questions: [named(text, f)] });
        expect(refused).toEqual([]);
      }
    }));

  test('does not support its first day after the record of it was deleted', () =>
    withNextRecord(async f => {
      const { id } = await firstDay(f, topic);
      await f.records.delete(kinds[topic], id);
      const question = named('10월 1일', f);
      const saved = await f.save({ questions: [question] });
      expect(saved.refused).toEqual([
        { id: question.identity.id, reason: 'unsupported_value' },
      ]);
      expect(await f.records.list('visit_question')).toEqual([]);
    }));
});

test('a day is the local day of the period, not the day in UTC', async () => {
  const f = await visitHealthFixture('symptoms');
  try {
    await f.records.put('symptom_entry', {
      ...(await firstDay(f, 'symptoms')),
      ...{ id: 'early', effectiveAt: '2026-10-01T21:00:00Z' },
    } as never);
    await f.records.delete('symptom_entry', 'period-observation');
    const scope: HealthContextScope = {
      ...{ kind: 'health_context_period', version: 1, topic: 'symptoms' },
      window: {
        fromInclusive: '2026-09-30T15:00:00Z',
        toExclusive: '2026-10-04T15:00:00Z',
        timeZone: 'Asia/Seoul',
      },
    };
    const report = await f.read(scope.window, [scope.topic]);
    expect(currentCitedPeriod(scope, 'earlier', report)).toMatchObject({
      changed: true,
      recordDates: ['2026-10-02'],
    });
  } finally {
    f.close();
  }
});

test('another cited period does not lend its first day', async () => {
  const f = await visitHealthFixture('measurements');
  try {
    const put = (id: string, concept: string, at: string) =>
      f.records.put('health_observation', {
        ...f.observation,
        ...{ id, concept, effectiveAt: at, recordedAt: at, ingestedAt: now },
      } as never);
    await put('third-day', 'heart_rate', '2026-10-03T01:00:00Z');
    await put('steps', 'step_count', '2026-10-02T01:00:00Z');
    const registry = new LocalEvidenceReferenceRegistry();
    const alias = registerHealthContextEvidence({
      ...{ registry, read: f.read },
      report: await f.read(periodWindow, ['activity']),
      scope: {
        ...{ kind: 'health_context_period', version: 1, topic: 'activity' },
        window: periodWindow,
      },
    });
    const activity = await f.prepared.reloadPersonalEvidence(
      registry.resolve(alias)!,
    );
    await f.records.delete('health_observation', f.observation.id);
    const question = {
      ...named('10월 1일', f),
      citations: [f.item, activity!],
    };
    const saved = await f.save({ questions: [question] });
    expect(saved.refused).toHaveLength(1);
  } finally {
    f.close();
  }
});
