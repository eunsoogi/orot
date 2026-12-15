import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { bindSavedMemoryDatabase } from '../../memory/savedMemoryReturn';
import { subscribeAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';

/** Subscribe before seeding so the test can clear just the setup events.
 * The mounted owner remains live until the caller unsubscribes and unmounts. */
export function savedMemoryCommitFixture() {
  const f = createHealthEvidenceTestDatabase();
  const db = guardedNativeDatabase(f.database);
  const storage = new SqlCipherAgentMemoryStorage(db);
  const signal = jest.fn();
  const stop = subscribeAgentMemoryVisibility(db, () => true, signal);
  const read = async () => {
    const rows = await readSavedLocalMemoryDatabase(db, () => true);
    bindSavedMemoryDatabase(rows, () => true);
    return rows;
  };
  const append = async (id: string) =>
    storage.append({
      id,
      text: 'Visible ' + id,
      vector: new Float32Array([1]),
      tags: [],
      entities: [],
      importance: 0.5,
      createdAt: 1000,
      reinforcements: 0,
      meta: {
        memoryKey: id,
        kind: 'preference',
        provenance: { sourceIds: [], reviewState: 'user_confirmed' },
      },
    });
  return {
    append,
    f,
    read,
    signal,
    stop,
    storage,
    async seed() {
      await prepareBorrowedDatabase(db);
      await append('review-first');
      await append('review-other');
    },
  };
}
