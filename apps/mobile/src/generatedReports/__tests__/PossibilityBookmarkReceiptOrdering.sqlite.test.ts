import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { aliasProtectedReadEpoch } from '../../storage/protectedReadEpoch';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  readSavedBookmarkStamps,
  unlinkSavedBookmark,
} from '../../storage/savedBookmarkIncarnations';
import { captureIndependentReadRevision } from '../../storage/protectedReadRevision';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { selectedPossibilityBookmark } from '../selectedPossibilityBookmark';
import { holdMockHealthSummaryProtection } from '../testSupport/standaloneHealthSummaryFixture';
import { fixture } from '../testSupport/standalonePossibilityBookmarkFixture';

/** The receipt obtained before a committed removal must never overwrite the
 * newer event while the same passive selected read is about to publish. */
test('an overtaken pin snapshot follows only its exact owner removal and renewed link', async () => {
  holdMockHealthSummaryProtection();
  const { f, original, database } = await fixture(':memory:', true);
  const foreign = await fixture(':memory:', true);
  const signal = new AbortController();
  const storage = createConversationArtifactStorage(database);
  const foreignStorage = createConversationArtifactStorage(foreign.database);
  const originalRevision = fingerprint(original);
  let entered!: () => void;
  let release!: () => void;
  const captured = new Promise<void>(resolve => {
    entered = resolve;
  });
  const hold = new Promise<void>(resolve => {
    release = resolve;
  });
  const delayed: SqlDatabase = {
    async execute(query, values) {
      const result = await database.execute(query, values);
      if (query.includes('SELECT pin.revision')) {
        entered();
        await hold;
      }
      return result;
    },
    transaction: work => database.transaction(work),
  };
  // Hold only the completed read receipt, not the guarded native queue.
  aliasProtectedReadEpoch(database, delayed);
  try {
    expect(foreign.original.id).toBe(original.id);
    expect(fingerprint(foreign.original)).toBe(originalRevision);
    expect(
      await storage.bookmarkDiseasePossibilities({
        id: original.id,
        revision: originalRevision,
        current: () => true,
      }),
    ).toBe(true);
    const read = selectedPossibilityBookmark(
      delayed,
      original.id,
      { revision: originalRevision, sourceChanged: false },
      signal.signal,
      () => true,
    );
    await captured;
    const stamp = (await readSavedBookmarkStamps(database)).find(
      row => row.id === original.id,
    )!;
    const lease = captureIndependentReadRevision(database)!;
    expect(
      await unlinkSavedBookmark(database, stamp, {
        current: () => true,
        confirm: async () => true,
        catalogStillCurrent: lease.current,
      }),
    ).toBe(true);
    expect(
      await foreignStorage.bookmarkDiseasePossibilities({
        id: foreign.original.id,
        revision: fingerprint(foreign.original),
        current: () => true,
      }),
    ).toBe(true);
    release();
    const selected = await read;
    const kept = selected?.bookmarkStored;
    expect(kept?.getSnapshot()).toBe(false);
    expect(
      await storage.bookmarkDiseasePossibilities({
        id: original.id,
        revision: originalRevision,
        current: () => true,
      }),
    ).toBe(true);
    expect(kept?.getSnapshot()).toBe(true);
    const currentLease = captureIndependentReadRevision(database)!;
    expect(
      await unlinkSavedBookmark(database, stamp, {
        current: () => true,
        confirm: async () => true,
        catalogStillCurrent: currentLease.current,
      }),
    ).toBe(false);
    expect(kept?.getSnapshot()).toBe(true);
  } finally {
    release();
    signal.abort();
    foreign.f.close();
    f.close();
  }
});
