import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createGeneratedReportReader } from '../../../generatedReports/readers';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { SavedRecordSummarySource } from '../../../diseaseHypotheses/savedSummaries';
import type { AiFeatureLocalData } from '../localData';
import { readRetainedRecordSource } from '../readRetainedRecordSource';
import {
  dailyPatternInput,
  openDailyPatterns,
} from '../testSupport/dailyPatternRun';

jest.setTimeout(60_000);

test('many records a day never take a question away when the period gets longer', async () => {
  const f = await openDailyPatterns({
    sleepSegments: 38,
    stepPackets: 38,
    workoutSessions: 2,
  });
  try {
    const [two, four, eight] = [
      await f.offered(2),
      await f.offered(4),
      await f.offered(8),
    ];
    expect(four).toEqual(expect.arrayContaining([...two]));
    expect(eight).toEqual(expect.arrayContaining([...four]));
    const plan = eight.find(
      ({ exposure, outcome }) =>
        exposure === 'asleep-duration' && outcome === 'workout-elapsed-minutes',
    )!;
    const { result } = await f.compare(plan, 8, false);
    expect(result.references).toHaveLength(108);
    await expect(
      f.service.openSource(result, result.references[0]!, dailyPatternInput),
    ).resolves.toMatchObject({
      status: 'available',
      document: { records: { length: 38 } },
    });
  } finally {
    f.sqlite.close();
  }
});

test('a result that fits still cites each record on its own', async () => {
  const f = await openDailyPatterns();
  try {
    const plan = (await f.offered(2)).find(
      ({ exposure, outcome }) =>
        exposure === 'asleep-duration' && outcome === 'body-mass',
    )!;
    const { opened } = await f.compare(plan, 2);
    // 13 nights leave out the middle one: 12 weights and 36 sleep records.
    expect(opened).toHaveLength(48);
    expect(opened.every(ids => ids.length === 1)).toBe(true);
  } finally {
    f.sqlite.close();
  }
});

test('a saved result with day sources opens every counted record later', async () => {
  const f = await openDailyPatterns();
  try {
    // The conversation exists before the question, as on the screen.
    const storage = createConversationArtifactStorage(f.database);
    const session = 'eight-weeks';
    await storage.createSession(session, await storage.currentGeneration());
    const plan = (await f.offered(8)).find(
      ({ exposure, outcome }) =>
        exposure === 'asleep-duration' && outcome === 'workout-elapsed-minutes',
    )!;
    const { result, opened } = await f.compare(plan, 8);
    await expect(
      f.service.retain(result, {
        ...dailyPatternInput,
        requestText: 'Synthetic question',
        answer: 'Synthetic answer',
        onRetentionCandidate: async candidate => {
          const turn = {
            id: 'saved',
            sessionId: session,
            createdAt: '2035-03-01T00:00:00.000Z',
          };
          await storage.startRequest({
            ...turn,
            sessionVersion: 0,
            question: candidate.question,
          });
          await storage.append({
            ...candidate,
            ...turn,
            status: 'complete',
          });
        },
      }),
    ).resolves.toBe('saved');

    const unexpected = async () => {
      throw Error('A saved result must not read or compute again');
    };
    const reader = createGeneratedReportReader(
      f.database,
      { data: unexpected, records: unexpected },
      db => db === f.database,
    );
    const [row] = await reader.list();
    const detail = await reader.read(row!, dailyPatternInput.signal);
    expect(detail?.healthPattern).toMatchObject({
      planId: plan.id,
      lower: { count: 27 },
      upper: { count: 27 },
    });
    expect(detail?.conversationSources?.citations).toHaveLength(108);

    const stored = await f.database.execute(
      'SELECT result_json FROM conversation_artifacts',
    );
    const { sources } = JSON.parse(String(stored.rows[0]?.result_json)) as {
      sources: SavedRecordSummarySource[];
    };
    const data = {
      ...createLocalEvidenceData(f.database),
      repository: createLocalHealthEvidenceRepository(f.database),
    } as AiFeatureLocalData;
    const reopened: string[][] = [];
    for (const source of sources) {
      const read = await readRetainedRecordSource(
        source,
        data,
        dailyPatternInput.signal,
        false,
      );
      if (
        read.status !== 'available' ||
        read.document.sourceKind !== 'personal_record'
      )
        throw Error(read.status);
      reopened.push(read.document.records.map(({ record }) => record.id));
    }
    expect(reopened).toEqual(opened);
  } finally {
    f.sqlite.close();
  }
});
