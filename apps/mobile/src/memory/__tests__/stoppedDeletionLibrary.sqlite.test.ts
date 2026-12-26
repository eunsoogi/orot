import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { trackStagedMedicalDocument } from '../../medicalDocuments/medicalDocumentLifecycle';
import {
  isDeletionStopped,
  subscribeStoppedDeletion,
} from '../../storage/stoppedSourceDeletions';
import {
  openApp,
  phoneLock,
  restart,
  stopDeletion,
} from '../testSupport/stoppedSourceDeletion';
import {
  deletionRecords,
  hashOf,
  kinds,
  newId,
  rowsOf,
  type Files,
} from '../testSupport/syntheticSources';

beforeEach(() => {
  phoneLock();
});

const fails = () => {
  throw new Error('Synthetic step 2 failure');
};
const closed = 'closed between the steps';
const cases = kinds.flatMap(kind =>
  (['list', 'detail'] as const).map(from => [kind, from] as const),
);

test.each(cases)(
  'a %s that cannot be finished stays closed, and the person can delete it again from the %s',
  (kind, from) =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      const broken = openApp({ database, files, kind, inStep2: fails });
      const told = jest.fn();
      const stop = subscribeStoppedDeletion(told);
      for (let opening = 0; opening < 2; opening++) {
        await broken.start();
        const rows = await broken.list();
        expect(
          Object.fromEntries(rows.map(row => [row.id, isDeletionStopped(row)])),
        ).toEqual({ [id]: true, [kept]: false });
        expect(await rowsOf(database, id)).toEqual(['source', 'text']);
        expect(await deletionRecords(database)).toEqual([]);
      }
      if (kind === 'document') {
        const detail = await broken.documents.getDocument(id);
        expect(detail?.evidenceSpans).toEqual([]);
        expect(isDeletionStopped(detail!)).toBe(true);
        expect(
          (await broken.documents.getDocument(kept))?.evidenceSpans,
        ).toHaveLength(1);
      }
      told.mockClear();
      await expect(broken.delete(id, from)).rejects.toThrow();
      expect(told).toHaveBeenCalled();
      stop();

      // The app closed again with the file hidden.
      files[id] = 'pending';
      await openApp({ database, files, kind }).delete(id, from);
      expect(files).toEqual({ [kept]: 'original' });
      expect(await rowsOf(database, id)).toEqual([]);
      expect(await deletionRecords(database)).toEqual([id]);
      close();
    }),
);

test.each(kinds)(
  'a list read while a %s is being deleted shows no failure',
  kind =>
    withReopenableDatabase(async f => {
      const { id, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      const noted: boolean[] = [];
      const app = openApp({ database, files, kind });
      const step2 = app.records.sourceRecords.delete;
      jest
        .spyOn(app.records.sourceRecords, 'delete')
        .mockImplementation(async (...args) => {
          const { noteStoppedDeletions } =
            require('../../storage/stoppedSourceDeletions') as typeof import('../../storage/stoppedSourceDeletions');
          const row = { id };
          await noteStoppedDeletions(app.records, [row]);
          noted.push(isDeletionStopped(row));
          return step2.apply(app.records.sourceRecords, args);
        });
      await app.delete(id, 'list');
      expect(noted).toEqual([false]);
      close();
    }),
);

test.each(kinds)(
  'a deletion by the person during the attempt of the app ends as deleted (%s)',
  kind =>
    withReopenableDatabase(async f => {
      const { id, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      const app = openApp({ database, files, kind });
      const attempt = app.start();
      const deleted = app.delete(id, 'detail');
      await attempt;
      expect(await deleted).toEqual(
        kind === 'document'
          ? { cleanupPending: false }
          : { audioCleanupPending: false },
      );
      expect(await deletionRecords(database)).toEqual([id]);
      close();
    }),
);

test.each(kinds)(
  'a %s that a restored backup brings back is deleted again in the same run',
  kind =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      await openApp({ database, files, kind }).start();
      expect(await rowsOf(database, id)).toEqual([]);
      // The first database still holds the row, as a restored backup does.
      const restored: Files = { [id]: 'original', [kept]: 'original' };
      const app = openApp({ database: f.database, files: restored, kind });
      await app.delete(id, 'detail');
      expect(await rowsOf(f.database, id)).toEqual([]);
      expect(restored).toEqual({ [kept]: 'original' });
      close();
    }),
);

const pickSame = (hash: string, id: string) => async () => {
  trackStagedMedicalDocument(id);
  return {
    id,
    displayName: 'synthetic.pdf',
    contentHash: hash,
    sections: [{ id: newId(), text: 'Again', startOffset: 0, endOffset: 5 }],
  };
};

test.each(['before the picker', 'while the review is open'] as const)(
  'the same file imported again is saved as a new document (%s)',
  when =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(
        f,
        'document',
        closed,
      );
      const { database, close } = await restart(filename);
      const again = newId();
      const works = when === 'before the picker';
      const app = openApp({
        database,
        files,
        kind: 'document',
        // The attempt before the picker fails, the one before the save works.
        inStep2: (() => {
          let failed = works;
          return () => {
            if (failed) return;
            failed = true;
            fails();
          };
        })(),
      });
      const service = app.documentService(pickSame(hashOf(id), again));
      const picked = await service.selectDocument();
      expect(await rowsOf(database, id)).toEqual(
        works ? [] : ['source', 'text'],
      );
      files[again] = 'original';
      expect(await service.saveDocument(picked!)).toBe('saved');
      expect(await rowsOf(database, id)).toEqual([]);
      await app.start();
      expect((await app.list()).map(row => row.id).sort()).toEqual(
        [kept, again].sort(),
      );
      expect(await rowsOf(database, again)).toEqual(['source', 'text']);
      expect(files).toEqual({ [kept]: 'original', [again]: 'original' });
      close();
    }),
);

test('an import over a deletion that cannot be finished is refused, not called a duplicate', () =>
  withReopenableDatabase(async f => {
    const { id, files, filename } = await stopDeletion(f, 'document', closed);
    const { database, close } = await restart(filename);
    const again = newId();
    const app = openApp({ database, files, kind: 'document', inStep2: fails });
    const service = app.documentService(pickSame(hashOf(id), again));
    const picked = await service.selectDocument();
    await expect(service.saveDocument(picked!)).rejects.toMatchObject({
      code: 'SAVE_FAILED',
    });
    expect(await rowsOf(database, again)).toEqual([]);
    close();
  }));
