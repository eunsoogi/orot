import { openApp, phoneLock } from '../testSupport/stoppedSourceDeletion';
import { waitFor } from '@testing-library/react-native';
import { chunkStructuredRecord } from '@orot/rag';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import {
  audioSource,
  transcriptSegment,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import {
  pendingSymptomDeletions,
  removeLegacySymptom,
} from '../../routes/legacySymptomDeletion';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import { settleStoppedDeletions } from '../finishStoppedDeletions';

const actualRag = jest.requireActual<
  typeof import('../../rag/localE5RagService')
>('../../rag/localE5RagService').createLocalE5RagService;

const at = '2026-10-01T12:00:00Z';
const symptom = (id: string) => ({
  id,
  description: 'Synthetic legacy symptom',
  status: 'active' as const,
  effectiveAt: at,
  recordedAt: at,
  ingestedAt: at,
  provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' as const },
});

/** Commit a real deletion intent, then fail its second transaction. The same
 * identifier is deliberately used by unrelated typed record families. */
async function interruptedSymptom(database: Parameters<typeof launch>[0]) {
  await launch(database);
  const records = createRecordRepository(database);
  const source = audioSource('audio');
  await records.sourceRecords.create({
    ...source,
    contentHash: `sha256:${'a'.repeat(64)}`,
  });
  const segment = transcriptSegment(source.id);
  await records.transcripts.append([segment]);
  // Verify the physical segment row ID as well as its logical transcript ID.
  const ids = [segment.id, segment.transcriptId].sort();
  const kept = symptom('synthetic-unmarked-symptom');
  for (const id of ids) await records.put('symptom_entry', symptom(id));
  await records.put('symptom_entry', kept);
  const history = createManualHistoryRepository(database, {
    createId: () => segment.id,
  });
  await history.create({
    kind: 'note',
    title: 'Synthetic history',
    details: 'Retained evidence',
    effectiveDate: { status: 'unknown' },
  });
  for (const id of ids) {
    await expect(
      removeLegacySymptom(
        records,
        {
          deleteSymptom: async () => {
            throw new Error('Synthetic step 2 failure');
          },
        },
        id,
      ),
    ).rejects.toThrow('Synthetic step 2 failure');
    expect(await records.get('symptom_entry', id)).toMatchObject(symptom(id));
  }
  expect((await pendingSymptomDeletions(records)).sort()).toEqual(ids);
  expect(
    (
      await database.execute(
        'SELECT id FROM legacy_symptom_deleted ORDER BY id',
      )
    ).rows,
  ).toEqual(ids.map(id => ({ id })));
  return { ids, kept, source, segment };
}

test.each([false, true])(
  'finishes only confirmed legacy symptoms after restart (initially locked: %s)',
  initiallyLocked =>
    withReopenableDatabase(async fixture => {
      const { ids, kept, source, segment } = await interruptedSymptom(
        fixture.database,
      );
      fixture.reopen();
      await launch(fixture.database);
      const lock = phoneLock(!initiallyLocked);
      const app = openApp({
        database: fixture.database,
        kind: 'recording',
        files: {},
      });
      // The native protection signal is synthetic; actual RAG cleanup and SQLite
      // removal are used, without embedding inference or any real model.
      jest.mocked(createLocalE5RagService).mockImplementation(actualRag);
      const execute = jest.spyOn(fixture.database, 'execute');
      const transaction = jest.spyOn(fixture.database, 'transaction');
      try {
        const history = createManualHistoryRepository(fixture.database);
        const assertRetained = async () => {
          expect(await app.records.get('symptom_entry', kept.id)).toMatchObject(
            kept,
          );
          expect(
            await app.records.transcripts.listForRecording(source.id),
          ).toMatchObject([segment]);
          expect(
            (
              await fixture.database.execute(
                "SELECT id, json_extract(payload_json, '$.transcriptId') AS transcript_id FROM transcript_segments WHERE id = ?",
                [segment.id],
              )
            ).rows,
          ).toEqual([{ id: segment.id, transcript_id: segment.transcriptId }]);
          expect(await history.getEvidence(segment.id)).toMatchObject({
            sourceEntryId: segment.id,
            text: 'Synthetic history\nRetained evidence',
          });
        };
        await assertRetained();
        const markedRows = () =>
          Promise.all(ids.map(id => app.records.get('symptom_entry', id)));
        expect(await markedRows()).toMatchObject(ids.map(symptom));
        expect((await pendingSymptomDeletions(app.records)).sort()).toEqual(
          ids,
        );
        execute.mockClear();
        transaction.mockClear();
        await app.start();
        if (initiallyLocked) {
          expect(execute).not.toHaveBeenCalled();
          expect(transaction).not.toHaveBeenCalled();
          expect(await markedRows()).toMatchObject(ids.map(symptom));
          await assertRetained();
          lock.set(true);
          await waitFor(async () => {
            expect(await markedRows()).toEqual([null, null]);
          });
        }
        expect(await markedRows()).toEqual([null, null]);
        expect(await pendingSymptomDeletions(app.records)).toEqual([]);
        await assertRetained();
      } finally {
        await settleStoppedDeletions();
        transaction.mockRestore();
        execute.mockRestore();
      }
    }),
);

test('a lock inside typed cleanup rolls back the pending symptoms, then unlock finishes them', () =>
  withReopenableDatabase(async fixture => {
    const { ids, kept, source, segment } = await interruptedSymptom(
      fixture.database,
    );
    fixture.reopen();
    await launch(fixture.database);
    const lock = phoneLock();
    const app = openApp({
      database: fixture.database,
      kind: 'recording',
      files: {},
    });
    let interrupted = false;
    jest.mocked(createLocalE5RagService).mockImplementation((...args) => {
      const rag = actualRag(...args);
      return {
        ...rag,
        async deleteSymptom(...input) {
          await rag.deleteSymptom(...input);
          if (!interrupted) {
            interrupted = true;
            lock.set(false);
          }
        },
      };
    });
    const markedRows = () =>
      Promise.all(ids.map(id => app.records.get('symptom_entry', id)));
    const chunkIds = ids
      .map(id => chunkStructuredRecord('symptom_entry', symptom(id)).id)
      .sort();
    const removedChunks = async () =>
      (
        await fixture.database.execute(
          'SELECT chunk_id FROM rag_embedding_removed_chunks ORDER BY chunk_id',
        )
      ).rows;
    try {
      await app.start();
      expect(interrupted).toBe(true);
      expect(await removedChunks()).toEqual([]);
      expect(await markedRows()).toMatchObject(ids.map(symptom));
      expect((await pendingSymptomDeletions(app.records)).sort()).toEqual(ids);
      lock.set(true);
      await waitFor(async () => {
        expect(await markedRows()).toEqual([null, null]);
      });
      expect(await pendingSymptomDeletions(app.records)).toEqual([]);
      expect(await removedChunks()).toEqual(
        chunkIds.map(chunk_id => ({ chunk_id })),
      );
      expect(await app.records.get('symptom_entry', kept.id)).toMatchObject(
        kept,
      );
      expect(
        await app.records.transcripts.listForRecording(source.id),
      ).toMatchObject([segment]);
    } finally {
      await settleStoppedDeletions();
    }
  }));

test('a historical fence alone is never a confirmed pending deletion', () =>
  withReopenableDatabase(async fixture => {
    const { ids, kept } = await interruptedSymptom(fixture.database);
    await fixture.database.execute(
      'INSERT INTO legacy_symptom_deleted (id) VALUES (?)',
      [kept.id],
    );
    fixture.reopen();
    await launch(fixture.database);
    phoneLock();
    const app = openApp({
      database: fixture.database,
      kind: 'recording',
      files: {},
    });
    jest.mocked(createLocalE5RagService).mockImplementation(actualRag);
    await app.start();
    expect(
      await Promise.all(ids.map(id => app.records.get('symptom_entry', id))),
    ).toEqual([null, null]);
    expect(await pendingSymptomDeletions(app.records)).toEqual([]);
    expect(await app.records.get('symptom_entry', kept.id)).toMatchObject(kept);
  }));
