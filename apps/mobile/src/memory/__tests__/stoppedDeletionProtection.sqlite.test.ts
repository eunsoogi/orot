import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  duringLocalActivity,
  whileClearingLocalData,
} from '../../localDataClear/localDataClearActivity';
import {
  openApp,
  phoneLock,
  restart,
  stopDeletion,
  withoutLockSignal,
} from '../testSupport/stoppedSourceDeletion';
import {
  deletionRecords,
  kinds,
  rowsOf,
} from '../testSupport/syntheticSources';
import { finishStoppedDeletions } from '../finishStoppedDeletions';

const closed = 'closed between the steps';
const settle = async (done: () => Promise<boolean>) => {
  for (let turn = 0; turn < 500 && !(await done()); turn++)
    await new Promise<void>(resolve => setImmediate(() => resolve()));
};

test.each(kinds)(
  'nothing of a %s is read or deleted while the phone is locked; it is finished after the unlock',
  kind =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      const lock = phoneLock(false);
      const app = openApp({ database, files, kind });
      const execute = jest.spyOn(database, 'execute');
      await app.start();
      await app.start();
      expect(execute).not.toHaveBeenCalled();
      expect(files[id]).toBe('pending');
      expect(await rowsOf(database, id)).toEqual(['source', 'text']);

      lock.set(true);
      await settle(async () => files[id] === undefined);
      await finishStoppedDeletions();
      expect(await rowsOf(database, id)).toEqual([]);
      expect(files).toEqual({ [kept]: 'original' });
      expect(await deletionRecords(database)).toEqual([id]);
      close();
    }),
);

test.each(kinds)(
  'a lock during the second step of a %s keeps its rows and file until the unlock',
  kind =>
    withReopenableDatabase(async f => {
      const { id, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      const lock = phoneLock();
      const app = openApp({ database, files, kind });
      const step2 = app.records.sourceRecords.delete;
      const second = jest
        .spyOn(app.records.sourceRecords, 'delete')
        .mockImplementationOnce(async (...args) => {
          lock.set(false);
          return step2.apply(app.records.sourceRecords, args);
        });
      await app.start();
      expect(second).toHaveBeenCalledTimes(1);
      expect(await rowsOf(database, id)).toEqual(['source', 'text']);
      expect(files[id]).toBe('original');
      expect(await deletionRecords(database)).toEqual([]);

      lock.set(true);
      await settle(async () => files[id] === undefined);
      await finishStoppedDeletions();
      expect(await deletionRecords(database)).toEqual([id]);
      close();
    }),
);

test('without a lock signal the app finishes nothing on its own', () =>
  withReopenableDatabase(async f => {
    phoneLock();
    const { id, files, filename } = await stopDeletion(f, 'document', closed);
    const { database, close } = await restart(filename);
    withoutLockSignal();
    await openApp({ database, files, kind: 'document' }).start();
    expect(await rowsOf(database, id)).toEqual(['source', 'text']);
    close();
  }));

test('a running recording goes on: neither it nor a stopped deletion is touched', () =>
  withReopenableDatabase(async f => {
    phoneLock();
    const { id, kept, files, filename } = await stopDeletion(
      f,
      'recording',
      closed,
    );
    const { database, close } = await restart(filename);
    // `kept` is the capture that is running now: its file is still written.
    const capture = { state: 'recording' };
    const active = openApp({
      database,
      files,
      kind: 'recording',
      recordingStopped: async () => {
        if (capture.state !== 'stopped') throw new Error('RECORDING_ACTIVE');
      },
    });
    const before = { ...files };
    await active.start();
    expect(files).toEqual(before);
    expect(capture.state).toBe('recording');
    expect(await rowsOf(database, id)).toEqual(['source', 'text']);
    expect(await rowsOf(database, kept)).toEqual(['source', 'text']);

    capture.state = 'stopped';
    await active.start();
    expect(files).toEqual({ [kept]: 'original' });
    expect(await rowsOf(database, id)).toEqual([]);
    expect(await rowsOf(database, kept)).toEqual(['source', 'text']);
    close();
  }));

test.each([
  ['all data is being deleted', whileClearingLocalData],
  [
    'a backup is being made',
    (work: () => Promise<void>) => duringLocalActivity('backup', work),
  ],
] as const)('nothing is finished while %s', (_name, during) =>
  withReopenableDatabase(async f => {
    phoneLock();
    const { id, files, filename } = await stopDeletion(f, 'document', closed);
    const { database, close } = await restart(filename);
    const app = openApp({ database, files, kind: 'document' });
    await during(() => app.start());
    expect(files[id]).toBe('pending');
    expect(await rowsOf(database, id)).toEqual(['source', 'text']);
    await app.start();
    expect(await rowsOf(database, id)).toEqual([]);
    close();
  }),
);
