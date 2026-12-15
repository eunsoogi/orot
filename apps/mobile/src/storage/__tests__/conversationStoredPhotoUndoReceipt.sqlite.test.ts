import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createConversationStoredPhotos } from '../../ragConversation/conversationStoredPhotos';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import * as nativeProtection from '../nativeProtectedData';

test('keeps a photo published before Hide while the save receipt is in flight', async () => {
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
    const handle = await retention.hide(1);
    releaseReceipt();
    await writing;
    expect(
      await photo.read({ id: 'owned', version: 0 }, reply, () => true),
    ).toBeUndefined();
    await retention.undo(1, handle);
    expect(
      await photo.read({ id: 'owned', version: 2 }, reply, () => true),
    ).toEqual(images);
    await retention.finalize(await retention.hide(1));
    expect(files.has(reply)).toBe(false);
  } finally {
    releaseReceipt();
    retention.invalidate();
    witness.mockRestore();
    connection.close();
  }
});
