import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  seedSelectedEncounterDetails,
  seedSelectedEncounterDispatch,
} from '../../../e2e/selectedEncounterRecordings';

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
