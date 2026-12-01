import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createConversationStoredPhotos } from '../../ragConversation/conversationStoredPhotos';

const createdAt = '2026-10-05T00:00:00.000Z';
const exact = 'photo-reply:' + '1'.repeat(32);
const legacy = 'photo-reply:' + '2'.repeat(32);
const images = ['/9j/4P/Z', '/9j/4f/Z'];

test('reopens only the ordered bundle of the exact current committed reply', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-stored-photo-links-'));
  const path = join(root, 'records.sqlite');
  let connection = openSqliteTestDatabase(path);
  try {
    await runMigrations(connection.database);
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
    connection.close();
    connection = openSqliteTestDatabase(path);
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
    const hidden = await storage.hideSession('owned', 0);
    expect(
      await photo.read({ id: 'owned', version: 0 }, exact, () => true),
    ).toBeUndefined();
    expect(await storage.listStoredPhotoReplies()).toEqual(
      expect.arrayContaining([exact, legacy]),
    );
    await storage.finalizeHiddenSession('owned', hidden!);
    await photo.reconcile();
    expect(native.reconcile).toHaveBeenCalledWith([]);
    expect(
      await photo.read({ id: 'owned', version: 0 }, exact, () => true),
    ).toBeUndefined();
  } finally {
    connection.close();
    rmSync(root, { recursive: true, force: true });
  }
});
