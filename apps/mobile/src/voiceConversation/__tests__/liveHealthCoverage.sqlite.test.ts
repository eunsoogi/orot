import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { act, waitFor } from '@testing-library/react-native';
import { NativeModules, Platform } from 'react-native';
import * as civilTime from '../../i18n/civilTime';
import { utf8ByteLength } from '../../aiFeatures/integration/evidenceUtils';
import {
  parseMaterial,
  readCoverageMaterial,
} from '../../healthEvidence/healthContext/testSupport/coverageMaterial';
import {
  coverageWindow,
  type CoverageSize,
  seedCoverageRecords,
} from '../../healthEvidence/healthContext/testSupport/coverageRecords';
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
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { nativeLiveCommonConversation } from '../nativeLiveCommonConversation';
import {
  emitFakeLiveReadyBatch,
  fakeLiveCommonNative,
  witness,
} from '../testSupport/fakeLiveCommonNative';
import {
  fixture,
  mockAllowedLiveRead,
} from '../testSupport/liveResponsesProtectedFixture';

jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: async () => 'authorized',
    reviewRead: mockAllowedLiveRead,
    isAuthorizationCurrent: current,
  }),
}));

// The tool binding, the read, the payload and the settlement are the ones of
// the app. Only the native end, the consent service and the records are made up.
async function voiceRead(
  topics: readonly HealthContextTopic[],
  seed?: (database: SqlDatabase) => Promise<void>,
  size: CoverageSize = 'short',
  more: object = {},
) {
  const storage = await fixture(async database => {
    await seedCoverageRecords(database, size);
    await seed?.(database);
  });
  const { policy } = witness;
  const registration = canonicalLiveCommonRegistration({ ...witness, policy });
  const bridge = fakeLiveCommonNative();
  const priorNative = NativeModules.VoiceRealtimeModule;
  const priorPlatform = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  NativeModules.VoiceRealtimeModule = bridge;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  const run = liveCommonConversationRun(
    () =>
      createLiveCommonHealthPort({
        native: nativeLiveCommonConversation()!,
        registration,
        settings: {
          kind: 'active',
          commonToolsPolicy: policy,
          current: () => true,
        } as Parameters<typeof createLiveCommonHealthPort>[0]['settings'],
        current: () => true,
        toolOwnerCurrent: () => true,
        protectedDataAvailable: async () => true,
        openData: async () => ({
          ...(await storage.openData()),
          resolveHealthContextWindow: async () => coverageWindow(size),
        }),
      }),
    () => true,
  );
  try {
    run.attach('coverage-call');
    await act(async () =>
      emitFakeLiveReadyBatch('coverage-call', registration, 'coverage-turn', {
        name: 'local-health-context',
        args: JSON.stringify({ topics, ...more }),
      }),
    );
    const settle = bridge.settleLiveCommonConversationResult;
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(1));
    const bytes = settle.mock.calls[0]![2];
    expect(utf8ByteLength(bytes)).toBeLessThanOrEqual(8192);
    const { items } = JSON.parse(bytes) as { items: { content: string }[] };
    return items.map(item => item.content);
  } finally {
    run.retire();
    NativeModules.VoiceRealtimeModule = priorNative;
    Object.defineProperty(Platform, 'OS', priorPlatform);
    storage.close();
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
    // One topic for each read, as all of the dense set exceed one voice result.
    for (const topic of HEALTH_CONTEXT_TOPICS)
      heard.push(...(await voiceRead([topic], seed, size)));
    const all = heard.join('\n');
    const { first, last, confirmed } = doseTimes;
    for (const { shown } of [earlyMorning, first, last, confirmed])
      expect(all).toContain(shown);
    expect(all).toContain('회/분');
    expect(all).toContain('걸음');
    expectAppWords(all);
  },
);
