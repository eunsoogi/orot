import { NativeModules } from 'react-native';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import * as storage from '../../storage/secureDatabase';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  seedSelectedEncounterDetails,
  seedSelectedEncounterDispatch,
} from '../../../e2e/selectedEncounterRecordings';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
}));

const fixtureID = 'synthetic-selected-encounter-test';

test('first-install fixtures persist both complete recordings and retain the last correction', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    const initialAppend = jest.spyOn(repository.transcripts, 'append');

    await seedSelectedEncounterDetails(repository, fixtureID);

    expect(
      initialAppend.mock.calls.map(([segments]) => segments.length),
    ).toEqual([9, 65]);
    for (const count of [9, 65]) {
      const source = `${fixtureID}:${count}`;
      const segments = await repository.transcripts.listForRecording(source);
      expect(segments.filter(segment => segment.revision === 1)).toHaveLength(
        count,
      );
      expect(segments).toHaveLength(count + 1);
      expect(segments.at(-1)).toMatchObject({
        id: `${source}:segment:${count - 1}:r2`,
        supersedesId: `${source}:segment:${count - 1}:r1`,
        audioRange: { startMs: (count - 1) * 40, endMs: count * 40 },
        provenance: {
          source: { sourceIdentifier: 'synthetic', sourceVersion: '1' },
        },
      });
    }
  } finally {
    close();
  }
});

test('the Stop and revocation fixture commits all nine initial segments in one append', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const repository = createRecordRepository(database);
    const initialAppend = jest.spyOn(repository.transcripts, 'append');

    await seedSelectedEncounterDispatch(repository, fixtureID);

    expect(initialAppend).toHaveBeenCalledTimes(1);
    const segments = await repository.transcripts.listForRecording(fixtureID);
    expect(segments.map(segment => segment.segmentOrdinal)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(segments.every(segment => segment.revision === 1)).toBe(true);
    expect(segments[0]?.id).toBe(`${fixtureID}:segment:r1`);
  } finally {
    close();
  }
});

test('the Apple Save fixture scripts only the current protected pages of its selected recording', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  const originalOwner = NativeModules.OrotSelectedEncounterPageOwner;
  const originalModel = NativeModules.OrotAppleModelMock;
  try {
    await runMigrations(database);
    jest
      .spyOn(storage, 'openLocalStorage')
      .mockResolvedValue(createRecordRepository(database));
    const select = jest
      .spyOn(providerSelectionStore, 'save')
      .mockResolvedValue(undefined);
    const verifyEmpty = jest.fn(async () => true);
    const enqueue = jest.fn(async (_: { prompt: string; text: string }) => {});
    NativeModules.OrotSelectedEncounterPageOwner = {
      selectedEncounterFixture: verifyEmpty,
    };
    NativeModules.OrotAppleModelMock = {
      configure: jest.fn(async () => {}),
      enqueue,
    };
    // The simulator-only module captures the installed native controls at import time.
    const { prepareAppleProtectedReview } =
      require('../../../e2e/selectedEncounterAppleReviewFixture') as typeof import('../../../e2e/selectedEncounterAppleReviewFixture');
    expect(await prepareAppleProtectedReview(fixtureID)).toBe('ready');
    expect(verifyEmpty).toHaveBeenCalledWith('verify-empty');
    expect(select).toHaveBeenCalledWith({
      providerId: 'apple-foundation-models',
      modelId: 'apple-foundation-models-system-default',
    });
    expect(enqueue).toHaveBeenCalledTimes(4);
    const [first, revised, reopenedFirst, reopenedRevision] =
      enqueue.mock.calls.map(([reply]) => reply);
    expect(reopenedFirst).toEqual(first);
    expect(reopenedRevision?.prompt).toBe(revised?.prompt);
    const source = fixtureID + ':9';
    expect(first?.prompt).toContain(source + ':segment:7:r1');
    expect(first?.prompt).not.toContain(source + ':segment:8:');
    expect(revised?.prompt).toContain(source + ':segment:8:r2');
    expect(revised?.prompt).not.toContain(source + ':segment:8:r1');
    expect(JSON.parse(revised!.text)).toMatchObject({
      value: {
        candidates: [
          { kind: 'plan', evidence: [{ segmentId: source + ':segment:8:r2' }] },
        ],
      },
      citations: [source + ':segment:8:r2'],
    });
    expect(JSON.parse(revised!.text).value.candidates[0].text).toBe(
      '추적 방문',
    );
    expect(JSON.parse(reopenedRevision!.text).value.candidates[0].text).toBe(
      '추적 방문 계획',
    );
  } finally {
    NativeModules.OrotSelectedEncounterPageOwner = originalOwner;
    NativeModules.OrotAppleModelMock = originalModel;
    jest.restoreAllMocks();
    close();
  }
});
