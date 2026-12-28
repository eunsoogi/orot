import { act, renderHook, waitFor } from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  openApp,
  phoneLock,
  restart,
  stopDeletion,
} from '../../memory/testSupport/stoppedSourceDeletion';
import {
  deletionRecords,
  kinds,
  rowsOf,
  save,
  type Files,
} from '../../memory/testSupport/syntheticSources';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import { isDeletionStopped } from '../../storage/stoppedSourceDeletions';
import { loadRecentSourceStorage } from '../recentSourceStorage';
import {
  loadRecentRecordsMedia,
  useRecentStoppedDeletions,
} from '../recentStoppedDeletions';

jest.mock('../recentSourceStorage', () => ({
  loadRecentSourceStorage: jest.fn(),
}));
let lock: ReturnType<typeof phoneLock>;
beforeEach(() => {
  lock = phoneLock();
});
const closed = 'closed between the steps';
const failing = jest.fn(() => {
  throw new Error('Synthetic step 2 failure');
});
const options = () => ({
  signal: new AbortController().signal,
  canRetry: async () => true,
});
function recentsOver(database: unknown) {
  jest.mocked(loadRecentSourceStorage).mockResolvedValue({
    openLocalAgentMemoryDatabase: async () => database,
    isCurrentLocalAgentMemoryDatabase: () => true,
  } as never);
}
const open = async () => {
  const rows = await loadRecentRecordsMedia(undefined, options());
  return Object.fromEntries(rows.map(row => [row.id, isDeletionStopped(row)]));
};

test.each(kinds)(
  'opening the recent records finishes a stopped deletion of a %s',
  kind =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      openApp({ database, files, kind });
      recentsOver(database);
      expect(await open()).toEqual({ [kept]: false });
      expect(await rowsOf(database, id)).toEqual([]);
      expect(await deletionRecords(database)).toEqual([id]);
      expect(files).toEqual({ [kept]: 'original' });
      close();
    }),
);

test.each(kinds)(
  'a %s that cannot be finished is named in the recent records, and a later page starts no attempt',
  kind =>
    withReopenableDatabase(async f => {
      const { id, kept, files, filename } = await stopDeletion(f, kind, closed);
      const { database, close } = await restart(filename);
      openApp({ database, files, kind, inStep2: failing });
      recentsOver(database);
      failing.mockClear();
      expect(await open()).toEqual({ [id]: true, [kept]: false });
      expect(failing).toHaveBeenCalledTimes(1);
      const [first] = await loadRecentRecordsMedia(undefined, options());
      expect(failing).toHaveBeenCalledTimes(2);
      const next = loadRecentRecordsMedia.cursorForPageRow(first!);
      await loadRecentRecordsMedia(next!, options());
      expect(failing).toHaveBeenCalledTimes(2);
      // Nothing is deleted while the phone is locked.
      lock.set(false);
      await loadRecentRecordsMedia(undefined, options());
      expect(failing).toHaveBeenCalledTimes(2);
      expect(await rowsOf(database, id)).toEqual(['source', 'text']);
      close();
    }),
);

test('rows on the screen name a deletion that stops later, without a new attempt', () =>
  withReopenableDatabase(async f => {
    await launch(f.database);
    const id = await save(f.database, 'document');
    const kept = await save(f.database, 'document');
    const files: Files = { [id]: 'original', [kept]: 'original' };
    const app = openApp({
      database: f.database,
      files,
      kind: 'document',
      inStep2: failing,
    });
    recentsOver(f.database);
    const rows = await loadRecentRecordsMedia(undefined, options());
    expect(rows.some(isDeletionStopped)).toBe(false);
    let renders = 0;
    await renderHook(() => {
      renders++;
      useRecentStoppedDeletions(rows);
    });
    const before = renders;
    failing.mockClear();
    await act(async () => {
      await expect(app.delete(id, 'detail')).rejects.toThrow();
    });
    await waitFor(() => expect(renders).toBeGreaterThan(before));
    expect(rows.filter(isDeletionStopped).map(row => row.id)).toEqual([id]);
    expect(failing).toHaveBeenCalledTimes(1);
  }));
