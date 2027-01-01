import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationStoredPhotos } from '../../ragConversation/conversationStoredPhotos';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import * as nativeProtection from '../nativeProtectedData';

test('retires a published photo when final deletion races with its save receipt', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  const witness = jest
    .spyOn(nativeProtection, 'createNativeProtectedDataWitness')
    .mockReturnValue({
      isForeground: () => true,
      confirmAvailable: async () => true,
      readAvailability: async () => true,
      subscribeToLoss: () => () => {},
    });
  const storage = createConversationArtifactStorage(connection.database);
  const reply = 'photo-reply:' + 'a'.repeat(32);
  const images = ['/9j/4P/Z'];
  const files = new Map<string, readonly string[]>();
  let mounted = true;
  let releaseReceipt = () => {};
  let reportPublished = () => {};
  const receipt = new Promise<boolean>(resolve => {
    releaseReceipt = () => resolve(true);
  });
  const published = new Promise<void>(resolve => {
    reportPublished = resolve;
  });
  const photo = createConversationStoredPhotos(
    async () => storage,
    () => ({
      async save(id, _session, _version, photos) {
        files.set(id, photos);
        reportPublished();
        return receipt;
      },
      async read(id) {
        return files.get(id);
      },
      async reconcile(retained) {
        for (const id of files.keys())
          if (!retained.includes(id)) files.delete(id);
      },
    }),
  );
  const createdAt = '2026-10-05T00:00:00.000Z';
  const retention = createConversationSessionRetention({
    openStorage: async () => storage,
    createId: () => 'unexpected-new-conversation',
    now: () => createdAt,
    reconcileStoredPhotos: photo.reconcile,
  });
  try {
    await prepareBorrowedDatabase(connection.database);
    await storage.createSession('owned', await storage.currentGeneration());
    await storage.writeDirectPhotoReply(
      'owned',
      0,
      { id: reply, createdAt, text: 'Completed photo reply' },
      () => true,
    );
    await retention.attachExisting(1, 'owned', 0);
    const writing = photo.store(
      { id: 'owned', version: 0 },
      reply,
      images,
      () => mounted,
    );
    await published;
    mounted = false;
    const committed = Promise.withResolvers<void>();
    const remove = storage.removeOwnedSession;
    jest
      .spyOn(storage, 'removeOwnedSession')
      .mockImplementationOnce(async (...args) => {
        const result = await remove(...args);
        committed.resolve();
        return result;
      });
    const removing = retention.remove(1);
    // Logical deletion must commit before the held native save acknowledges.
    // Cleanup itself serializes after that receipt rather than deadlocking the test.
    await committed.promise;
    expect(await storage.activeSessionVersion('owned')).toBeNull();
    expect(files.has(reply)).toBe(true);
    releaseReceipt();
    expect(await writing).toBe(false);
    await removing;
    expect(
      await photo.read({ id: 'owned', version: 0 }, reply, () => true),
    ).toBeUndefined();
    expect(files.has(reply)).toBe(false);
  } finally {
    releaseReceipt();
    retention.invalidate();
    witness.mockRestore();
    connection.close();
  }
});
