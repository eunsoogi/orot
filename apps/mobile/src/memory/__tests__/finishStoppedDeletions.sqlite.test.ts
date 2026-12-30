import { pairRows } from '../../../test-support/pairRows';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { isDeletionStopped } from '../../storage/stoppedSourceDeletions';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import {
  openApp,
  phoneLock,
  restart,
  stopDeletion,
} from '../testSupport/stoppedSourceDeletion';
import {
  column,
  deletionRecords,
  kinds,
  rowsOf,
  save,
  type Files,
} from '../testSupport/syntheticSources';

beforeEach(() => {
  phoneLock();
});

const stops = ['step 2 fails', 'closed between the steps'] as const;
const openings = ['start', 'list'] as const;
const cases = pairRows(
  kinds,
  stops.flatMap(stop => openings.map(opening => [stop, opening] as const)),
).map(([kind, row]) => [kind, ...row] as const);

test.each(cases)(
  'a stopped deletion of a %s (%s) is finished by the next %s',
  (kind, stop, opening) =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(f, kind, stop);
      f.disconnect();
      const { database, close } = await restart(filename);
      expect(await rowsOf(database, id)).toEqual(['source', 'text']);
      const app = openApp({ database, files, kind });
      if (opening === 'start') {
        await app.start();
        expect(await rowsOf(database, id)).toEqual([]);
      }
      const rows = await app.list();
      expect(rows.map(row => row.id)).toEqual([kept]);
      expect(rows.some(isDeletionStopped)).toBe(false);
      expect(files).toEqual({ [kept]: 'original' });
      expect(await rowsOf(database, id)).toEqual([]);
      expect(await rowsOf(database, kept)).toEqual(['source', 'text']);
      expect(await deletionRecords(database)).toEqual([id]);
      close();
    }),
);

test('leaving the document list between the steps does not stop the deletion', () =>
  withReopenableDatabase(async f => {
    await launch(f.database);
    const id = await save(f.database, 'document');
    const files: Files = { [id]: 'original' };
    const app = openApp({ database: f.database, files, kind: 'document' });
    let listed = true;
    const step2 = app.records.sourceRecords.delete;
    jest
      .spyOn(app.records.sourceRecords, 'delete')
      .mockImplementation(async (...args) => {
        listed = false;
        return step2.apply(app.records.sourceRecords, args);
      });
    await app.delete(id, 'list', () => listed);
    expect(listed).toBe(false);
    expect(files).toEqual({});
    expect(await rowsOf(f.database, id)).toEqual([]);
    expect(await deletionRecords(f.database)).toEqual([id]);
  }));

test('leaving the document list before the first step still deletes nothing', () =>
  withReopenableDatabase(async f => {
    await launch(f.database);
    const id = await save(f.database, 'document');
    const files: Files = { [id]: 'original' };
    const app = openApp({ database: f.database, files, kind: 'document' });
    await expect(app.delete(id, 'list', () => false)).rejects.toMatchObject({
      code: 'STALE_DOCUMENT',
    });
    expect(files).toEqual({ [id]: 'original' });
    expect(await rowsOf(f.database, id)).toEqual(['source', 'text']);
  }));

test('a recording whose hidden audio a restored backup does not hold is finished', () =>
  withReopenableDatabase(async f => {
    const { id, kept, files, filename } = await stopDeletion(
      f,
      'recording',
      'closed between the steps',
    );
    delete files[id];
    const { database, close } = await restart(filename);
    const app = openApp({ database, files, kind: 'recording' });
    await app.start();
    expect(await rowsOf(database, id)).toEqual([]);
    expect(files).toEqual({ [kept]: 'original' });
    close();
  }));

test('a recording without its audio and without a stopped deletion is not deleted', () =>
  withReopenableDatabase(async f => {
    await launch(f.database);
    const id = await save(f.database, 'recording');
    const app = openApp({ database: f.database, files: {}, kind: 'recording' });
    await expect(app.delete(id, 'list')).rejects.toMatchObject({
      code: 'RECORDING_FILE_MISSING',
    });
    expect(await rowsOf(f.database, id)).toEqual(['source', 'text']);
  }));

describe.each(kinds)('only a deletion of this %s counts', kind => {
  const mark = (id: string, ...marks: string[]) => [
    ...marks.map(
      value =>
        `INSERT OR IGNORE INTO typed_deletion_markers VALUES ('agent_memory_removed_sources', '${id}', '${value}')`,
    ),
    `INSERT OR IGNORE INTO agent_memory_removed_sources VALUES ('${id}')`,
  ];
  test.each([
    ['no mark', () => []],
    ['a mark without a kind', (id: string) => mark(id)],
    ['a mark for every kind', (id: string) => mark(id, '*')],
    [
      'such a mark beside its own',
      (id: string) => mark(id, '*', 'source_record'),
    ],
    [
      'a mark of another kind',
      (id: string) => [
        // As the app writes a typed mark: without this row, `*` is added.
        `INSERT INTO typed_deletion_write_context VALUES ('agent_memory_removed_sources', '${id}')`,
        ...mark(id, 'evidence_span'),
        `DELETE FROM typed_deletion_write_context WHERE source_id = '${id}'`,
      ],
    ],
    [
      'a mark that is not one of the first step',
      (id: string) => [
        `INSERT INTO typed_deletion_markers VALUES ('agent_memory_removed_sources', '${id}', 'source_record')`,
      ],
    ],
  ] as const)('%s', (_name, statements) =>
    withReopenableDatabase(async f => {
      await launch(f.database);
      const ids = [
        await save(f.database, kind),
        await save(f.database, kind),
        await save(f.database, kind),
      ];
      for (const id of ids)
        for (const sql of statements(id)) await f.database.execute(sql);
      const files = Object.fromEntries(
        ids.map(id => [id, 'original'] as const),
      );
      const app = openApp({ database: f.database, files, kind });
      await app.start();
      const rows = await app.list();
      expect(rows.map(row => row.id).sort()).toEqual([...ids].sort());
      expect(rows.some(isDeletionStopped)).toBe(false);
      expect(Object.keys(files).sort()).toEqual([...ids].sort());
      expect(await deletionRecords(f.database)).toEqual([]);
      for (const id of ids)
        expect(await rowsOf(f.database, id)).toEqual(['source', 'text']);
      if (kind === 'document')
        expect(
          (await app.documents.getDocument(ids[0]!))?.evidenceSpans,
        ).toHaveLength(1);
      expect(
        await column(f.database, 'SELECT count(*) FROM source_records'),
      ).toEqual(['3']);
    }),
  );
});
