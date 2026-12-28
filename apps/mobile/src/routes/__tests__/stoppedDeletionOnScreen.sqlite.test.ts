import { act, renderHook, waitFor } from '@testing-library/react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  openApp,
  phoneLock,
  stopDeletion,
} from '../../memory/testSupport/stoppedSourceDeletion';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import { save, type Files } from '../../memory/testSupport/syntheticSources';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import { isDeletionStopped } from '../../storage/stoppedSourceDeletions';
import { loadRecentSourceStorage } from '../recentSourceStorage';
import { readSelectedRecentRecording } from '../recentSourceReader';
import { useStoppedDocumentDeletions } from '../useStoppedDocumentDeletions';

jest.mock('../recentSourceStorage', () => ({
  loadRecentSourceStorage: jest.fn(),
}));
beforeEach(() => {
  phoneLock();
});

test('a list on the screen closes the document whose deletion stops in its detail', () =>
  withReopenableDatabase(async f => {
    await launch(f.database);
    const id = await save(f.database, 'document');
    const kept = await save(f.database, 'document');
    const files: Files = { [id]: 'original', [kept]: 'original' };
    const app = openApp({
      database: f.database,
      files,
      kind: 'document',
      inStep2: () => {
        throw new Error('Synthetic step 2 failure');
      },
    });
    const rows = (await app.list()) as readonly MedicalDocumentSourceRecord[];
    expect(rows.some(isDeletionStopped)).toBe(false);
    const publish = jest.fn();
    await renderHook(() => useStoppedDocumentDeletions(rows, publish));
    await act(async () => {
      await expect(app.delete(id, 'detail')).rejects.toThrow();
    });
    await waitFor(() => expect(publish).toHaveBeenCalled());
    const [before, noted] = publish.mock.calls[0]!;
    expect(before).toBe(rows);
    expect(noted).not.toBe(rows);
    // The same row objects: they carry the owner that a deletion checks.
    expect(noted).toEqual(rows);
    expect(noted.every((row: object, i: number) => row === rows[i])).toBe(true);
    expect(rows.filter(isDeletionStopped).map(row => row.id)).toEqual([id]);
  }));

test('a recording opened from the recent records carries its stopped deletion', () =>
  withReopenableDatabase(async f => {
    const { id, kept, files } = await stopDeletion(
      f,
      'recording',
      'step 2 fails',
    );
    const { records } = openApp({
      database: f.database,
      files,
      kind: 'recording',
    });
    jest.mocked(loadRecentSourceStorage).mockResolvedValue({
      openLocalStorage: async () => records,
      isCurrentLocalRecordRepository: () => true,
    } as never);
    expect(isDeletionStopped((await readSelectedRecentRecording(id))!)).toBe(
      true,
    );
    expect(isDeletionStopped((await readSelectedRecentRecording(kept))!)).toBe(
      false,
    );
  }));
