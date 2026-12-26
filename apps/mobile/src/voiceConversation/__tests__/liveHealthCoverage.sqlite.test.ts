import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openHealthVoiceCall } from '../testSupport/openHealthVoiceCall';
import * as civilTime from '../../i18n/civilTime';
import {
  parseMaterial,
  readCoverageMaterial,
} from '../../healthEvidence/healthContext/testSupport/coverageMaterial';
import { type CoverageSize } from '../../healthEvidence/healthContext/testSupport/coverageRecords';
import {
  doseDaysMeaning,
  seedSkippedDoses,
  skippedDoseCounts,
} from '../../healthEvidence/healthContext/testSupport/skippedDoses';
import {
  earlyMorning,
  expectAppWords,
  seedEarlyMorningWeight,
} from '../../aiFeatures/integration/testSupport/earlyMorningRecords';
import {
  doseTimes,
  putMedicationRecords,
} from '../../aiFeatures/integration/testSupport/medicationRecords';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextTopic,
} from '../../healthEvidence/healthContext/types';

async function voiceRead(
  topics: readonly HealthContextTopic[],
  seed?: (database: SqlDatabase) => Promise<void>,
  size: CoverageSize = 'short',
  more: object = {},
) {
  const call = await openHealthVoiceCall({ size, seed });
  try {
    const { items } = await call.ask({ topics, ...more });
    return items.map(item => item.content);
  } finally {
    call.close();
  }
}

test('a voice read of all topics delivers the same material within the limit', async () => {
  const heard = await voiceRead(HEALTH_CONTEXT_TOPICS);
  const { topics } = await readCoverageMaterial('short');
  expect(heard.map(parseMaterial)).toEqual(
    HEALTH_CONTEXT_TOPICS.map(topic => topics[topic]),
  );
  expect(topics.sleep.sleep.recordCoverage.datesWithoutRecords).toBe(
    'none: every day of the period has a record',
  );
});

test('a voice read with a computed comparison and count delivers the material of Conversation', async () => {
  const numeric =
    'diff:2026-09-01,2026-09-03,2026-09-03,2026-09-05;count:sleep_asleep,min,lt,360';
  const [heard] = await voiceRead(['sleep'], undefined, 'short', {
    numeric,
  });
  const { topics } = await readCoverageMaterial('short', { numeric });
  expect(parseMaterial(heard!)).toEqual(topics.sleep);
  const plain = await readCoverageMaterial('short');
  expect(topics.sleep).not.toEqual(plain.topics.sleep);
});

const period = {
  fromInclusive: '2026-12-10T15:00:00.000Z',
  toExclusive: '2026-12-22T15:00:00.000Z',
  timeZone: 'Asia/Seoul',
};
// `liveHealthHeartRate` covers the heart-rate categories of `window`.
test.each([
  ['sleep', { days: 3650, detail: 'daily' }],
  ['sleep', { window: period, detail: 'weekly' }],
  [
    'medications',
    { window: { ...period, doseHistory: { page: 0, pageSize: 20 } } },
  ],
] as const)('a voice call runs a read of %s with %j', async (topic, more) => {
  const seed = (database: SqlDatabase) =>
    putMedicationRecords(createRecordRepository(database));
  expect(await voiceRead([topic], seed, 'short', more)).not.toEqual([]);
});

test('a voice call hears that the days of a medication include skipped doses', async () => {
  const [content] = await voiceRead(['medications'], seedSkippedDoses);
  const heard = parseMaterial(content!);
  expect(heard.medications).toEqual([
    expect.objectContaining(skippedDoseCounts),
  ]);
  expect(heard.statisticSemantics?.daysWithDoseRecords).toContain(
    doseDaysMeaning,
  );
});

test.each(['short', 'dense'] as const)(
  'a voice call hears the time and the unit in the words of the app from a %s record set',
  async size => {
    jest.spyOn(civilTime, 'deviceTimeZone').mockReturnValue('Asia/Seoul');
    const heard: string[] = [];
    const seed = async (database: SqlDatabase) => {
      await seedEarlyMorningWeight(database);
      await putMedicationRecords(createRecordRepository(database));
    };
    heard.push(...(await voiceRead(HEALTH_CONTEXT_TOPICS, seed, size)));
    const all = heard.join('\n');
    const { first, last, confirmed } = doseTimes;
    for (const { shown } of [earlyMorning, first, last, confirmed])
      expect(all).toContain(shown);
    expect(all).toContain('회/분');
    expect(all).toContain('걸음');
    expectAppWords(all);
  },
);
