import {
  prepareBorrowedDatabase,
  withReopenableDatabase,
} from '../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import * as nativeProtection from '../nativeProtectedData';
import { createConversationStoredPhotos } from '../../ragConversation/conversationStoredPhotos';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';

const createdAt = '2026-10-05T00:00:00.000Z';
const exact = 'photo-reply:' + '1'.repeat(32);
const legacy = 'photo-reply:' + '2'.repeat(32);
const images = ['/9j/4P/Z', '/9j/4f/Z'];

test('reopens only the ordered bundle of the exact current committed reply', async () => {
  await withReopenableDatabase(async connection => {
    let storage = createConversationArtifactStorage(connection.database);
    const generation = await storage.currentGeneration();
    await storage.createSession('owned', generation);
    await storage.createSession('foreign', generation);
    for (const id of [exact, legacy])
      await storage.writeDirectPhotoReply(
        'owned',
        0,
        { id, createdAt, text: 'Synthetic reply' },
        () => true,
      );
    connection.reopen();
    storage = createConversationArtifactStorage(connection.database);
    const native = {
      save: jest.fn(),
      read: jest.fn(async (reply: string) =>
        reply === exact ? images : undefined,
      ),
      discard: jest.fn(),
      reconcile: jest.fn(),
    };
    const photo = createConversationStoredPhotos(
      async () => storage,
      () => native,
    );
    expect(
      await photo.read({ id: 'owned', version: 0 }, exact, () => true),
    ).toEqual(images);
    expect(
      await photo.read({ id: 'owned', version: 0 }, legacy, () => true),
    ).toBeUndefined();
    expect(
      await photo.read({ id: 'foreign', version: 0 }, exact, () => true),
    ).toBeUndefined();
    expect(
      await photo.read({ id: 'owned', version: 1 }, exact, () => true),
    ).toBeUndefined();
    expect(
      await photo.read({ id: 'owned', version: 0 }, exact, () => false),
    ).toBeUndefined();
    let current = true;
    native.read.mockImplementationOnce(async () => {
      current = false;
      return images;
    });
    expect(
      await photo.read({ id: 'owned', version: 0 }, exact, () => current),
    ).toBeUndefined();
    await storage.removeOwnedSession('owned', 0);
    expect(
      await photo.read({ id: 'owned', version: 0 }, exact, () => true),
    ).toBeUndefined();
    expect(await storage.listStoredPhotoReplies()).toEqual([]);
    await photo.reconcile();
    expect(native.reconcile).toHaveBeenCalledWith([]);
    expect(
      await photo.read({ id: 'owned', version: 0 }, exact, () => true),
    ).toBeUndefined();
  });
});

test('reaps only deleted conversation files across committed deletion and restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-photo-removal-'));
  const path = join(root, 'records.sqlite');
  let connection = openSqliteTestDatabase(path);
  let storage = createConversationArtifactStorage(connection.database);
  const files = new Map([
    [exact, images],
    [legacy, images],
  ]);
  const photo = createConversationStoredPhotos(
    async () => storage,
    () => ({
      save: jest.fn(),
      read: async reply => files.get(reply),
      discard: jest.fn(),
      reconcile: async retained => {
        for (const reply of files.keys())
          if (!retained.includes(reply)) files.delete(reply);
      },
    }),
  );
  const retention = createConversationSessionRetention({
    openStorage: async () => storage,
    createId: () => 'unused',
    now: () => createdAt,
    reconcileStoredPhotos: photo.reconcile,
  });
  try {
    await prepareBorrowedDatabase(connection.database);
    const generation = await storage.currentGeneration();
    const active = 'photo-reply:' + '3'.repeat(32);
    for (const [session, reply] of [
      ['owned', exact],
      ['other', legacy],
      ['active', active],
    ] as const) {
      await storage.createSession(session, generation);
      await storage.writeDirectPhotoReply(
        session,
        0,
        { id: reply, createdAt, text: 'Synthetic reply' },
        () => true,
      );
    }
    files.set(active, images);
    await retention.attachExisting(1, 'owned', 0);
    const remove = storage.removeOwnedSession;
    jest
      .spyOn(storage, 'removeOwnedSession')
      .mockImplementationOnce(async (...args) => {
        const sources = await remove(...args);
        // A committed deletion is authoritative before the caller gets its receipt.
        await photo.reconcile();
        expect([...files.keys()]).toEqual([legacy, active]);
        return sources;
      });
    await retention.remove(1);
    expect(await storage.ownsStoredPhotoReply('owned', 0, exact)).toBe(false);
    expect([...files.keys()]).toEqual([legacy, active]);

    await retention.attachExisting(2, 'other', 0);
    // Delete durably without file reconciliation, then reopen with a new owner.
    await storage.removeOwnedSession('other', 0);
    retention.invalidate();
    connection.close();
    connection = openSqliteTestDatabase(path);
    storage = createConversationArtifactStorage(connection.database);
    expect(await storage.ownsStoredPhotoReply('other', 0, legacy)).toBe(false);
    await photo.reconcile();
    expect([...files.keys()]).toEqual([active]);
  } finally {
    retention.invalidate();
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('passes the exact saved reply version to the native background write boundary', async () => {
  const subscribe = jest.fn(() => () => {});
  const witness = jest
    .spyOn(nativeProtection, 'createNativeProtectedDataWitness')
    .mockReturnValue({
      isForeground: () => false,
      confirmAvailable: async () => true,
      readAvailability: async () => true,
      subscribeToLoss: subscribe,
    });
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(connection.database);
    const storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('owned', await storage.currentGeneration());
    await storage.writeDirectPhotoReply(
      'owned',
      0,
      { id: exact, createdAt, text: 'Completed photo reply' },
      () => true,
    );
    const save = jest.fn(async () => true);
    const read = jest.fn();
    const photo = createConversationStoredPhotos(
      async () => storage,
      () => ({ save, read, discard: jest.fn(), reconcile: jest.fn() }),
    );
    await photo.store({ id: 'owned', version: 1 }, exact, images, () => true);
    await photo.store({ id: 'owned', version: 0 }, legacy, images, () => true);
    expect(save).not.toHaveBeenCalled();
    await photo.store({ id: 'owned', version: 0 }, exact, images, () => true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(exact, 'owned', 0, images);
    expect(read).not.toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledWith(expect.any(Function));
  } finally {
    witness.mockRestore();
    connection.close();
  }
});
