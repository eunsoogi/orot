import { RecordingPartialDeletionError } from '../recordingDeletionFailure';
import { preference } from '../../../../../packages/agent-memory/__tests__/testFixtures';
import type { removeLocalSourceWithMemory } from '../../memory/removeSourceWithMemory';
import type { verifyRecordingDeletionPhaseIsolation } from './verifyRecordingDeletionPhaseIsolation';

type Harness = (
  id: string,
  removeSource?: typeof removeLocalSourceWithMemory,
) => ReturnType<Parameters<typeof verifyRecordingDeletionPhaseIsolation>[0]>;

export async function verifyRecordingPartialDeletion(
  harness: Harness,
  mode:
    'rollback' | 'unchanged' | 'empty' | 'fence' | 'confirmed' | 'unconfirmed',
) {
  if (mode === 'confirmed' || mode === 'unconfirmed')
    return verifyReportedDeletion(harness, mode === 'confirmed');
  const id = 'partial-recording-' + mode;
  const { library, memory, repository, audioOrder, storage } =
    await harness(id);
  const input = {
    ...preference,
    memoryKey: 'preference:' + id,
    provenance: {
      ...preference.provenance,
      sourceIds: [id],
      sourceDates: [{ sourceId: id, date: '2026-01-02T00:00:00Z' }],
    },
  };
  const read = jest.spyOn(repository, 'get');
  const remove = jest.spyOn(repository.sourceRecords, 'delete');
  const commit = jest.spyOn(storage, 'commitSourceCascade');
  try {
    if (mode !== 'empty') await memory.remember(input);
    if (mode === 'fence') commit.mockRejectedValueOnce(new Error('fence'));
    else if (mode === 'unchanged') remove.mockResolvedValueOnce(false);
    else remove.mockRejectedValueOnce(new Error('rollback'));
    const receipt = jest.fn();
    const failure = await library.deleteRecordingWithCommit!(id, receipt).catch(
      error => error,
    );
    expect(failure).toBeInstanceOf(Error);
    // The memory keeps its text without the recording, so nothing was deleted.
    expect(failure).not.toBeInstanceOf(RecordingPartialDeletionError);
    expect(receipt).not.toHaveBeenCalled();
    expect(audioOrder).toEqual(['stage', 'restore']);
    expect(await repository.get('source_record', id)).not.toBeNull();
    if (mode === 'fence') {
      expect(remove).not.toHaveBeenCalled();
      expect(await memory.getByKey(input.memoryKey)).not.toBeNull();
    } else {
      expect(await memory.getByKey(input.memoryKey)).toBeNull();
      await expect(memory.remember(input)).rejects.toThrow(/already removed/);
    }
    await library.deleteRecordingFromDetail!(id);
    expect(await repository.get('source_record', id)).toBeNull();
    expect(audioOrder).toEqual(['stage', 'restore', 'stage', 'commit']);
    await expect(memory.remember(input)).rejects.toThrow(/already removed/);
  } finally {
    read.mockRestore();
    commit.mockRestore();
    remove.mockRestore();
    await memory.close();
  }
}

/** A removal that stopped after it deleted a memory. */
async function verifyReportedDeletion(harness: Harness, confirmed: boolean) {
  const id = `partial-recording-confirmed-${confirmed}`;
  const { library, memory, repository, audioOrder } = await harness(
    id,
    async () => {
      if (!confirmed)
        jest
          .spyOn(repository, 'get')
          .mockRejectedValueOnce(new Error('read unavailable'));
      return { sourceDeleted: false, memoriesDeleted: 1 };
    },
  );
  try {
    const failure = await library.deleteRecording(id).catch(error => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure instanceof RecordingPartialDeletionError).toBe(confirmed);
    expect(audioOrder).toEqual(['stage', 'restore']);
    expect(await repository.get('source_record', id)).not.toBeNull();
  } finally {
    await memory.close();
  }
}
