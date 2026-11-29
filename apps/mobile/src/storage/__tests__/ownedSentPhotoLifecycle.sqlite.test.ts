import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { setupPhotoSend } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationPhotoImageSend } from '../../aiFeatures/integration/sendConversationPhotoImage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { cleanupNextOwnedSentPhoto } from '../ownedSentPhotoCleanup';
import {
  commitNewOwnedSentPhoto,
  readOwnedSentPhoto,
  setupOwnedSentPhotoReceipts,
} from '../ownedSentPhotoReceipt';

const replyId = 'photo-reply:' + '8'.repeat(32);
const fileId = '10000000-0000-4000-8000-000000000008';
const createdAt = '2026-11-26T08:00:00.000Z';

test.each([false, true])(
  'explicit owned terminal send (approved: %s) can exercise the dormant exact media lifecycle',
  async approve => {
    const folder = mkdtempSync(join(tmpdir(), 'orot-sent-photo-lifecycle-'));
    const dbFile = join(folder, 'synthetic.sqlite');
    let fixture = openSqliteTestDatabase(dbFile);
    try {
      const database = fixture.database;
      await runMigrations(database);
      const store = createConversationArtifactStorage(database);
      const generation = await store.currentGeneration();
      const lease = { sessionId: 'owned', version: 0, generation };
      await store.createSession(lease.sessionId, generation);
      const photo = setupPhotoSend({ approve });

      // The installed route must not start storing images implicitly. This fixture
      // alone opts into the dormant schema and supplies the fake protected file owner.
      expect(
        (
          await database.execute(
            "SELECT name FROM sqlite_master WHERE name = 'conversation_direct_photo_media'",
          )
        ).rows,
      ).toEqual([]);
      await setupOwnedSentPhotoReceipts(database);
      const current = photo.input.isCurrent;
      const result = await createConversationPhotoImageSend(photo.input)();
      expect(photo.input.confirm).toHaveBeenCalledTimes(1);
      expect(photo.ordinaryStart).not.toHaveBeenCalled();
      if (!approve) {
        expect(result.status).toBe('refused');
        expect(photo.startPhotoResponse).not.toHaveBeenCalled();
        expect(
          (
            await database.execute(
              'SELECT file_id FROM conversation_direct_photo_media',
            )
          ).rows,
        ).toEqual([]);
        return;
      }
      if (result.status !== 'answer')
        throw new Error('Synthetic terminal reply did not arrive');
      expect(photo.startPhotoResponse).toHaveBeenCalledTimes(1);
      const photoOnWire = photo.startPhotoResponse.mock.calls[0];
      // Keep the simulated private owner bound to the actual prepared bytes that
      // reached the fake native transport, not a new normalization or reply text.
      expect(JSON.stringify(photoOnWire)).toContain(photo.input.jpegBase64);
      const image = photo.input.jpegBase64;
      const privateBytes = new Map([[fileId, image]]);
      const discard = jest.fn(async () => {
        privateBytes.delete(fileId);
      });
      expect(
        await commitNewOwnedSentPhoto(
          database,
          lease,
          { id: replyId, createdAt, text: result.text },
          { receipt: { fileId }, discard },
          current,
        ),
      ).toBe(true);
      expect(discard).not.toHaveBeenCalled();
      fixture.close();
      fixture = openSqliteTestDatabase(dbFile);
      const reopened = fixture.database;
      const nativeRead = jest.fn(
        async ({ fileId: requested }: { fileId: string }) =>
          privateBytes.get(requested),
      );
      let unlocked = false;
      const owner = () => unlocked;
      expect(
        await readOwnedSentPhoto(reopened, lease, replyId, owner, nativeRead),
      ).toBeUndefined();
      unlocked = true;
      expect(
        await readOwnedSentPhoto(
          reopened,
          { ...lease, sessionId: 'foreign' },
          replyId,
          owner,
          nativeRead,
        ),
      ).toBeUndefined();
      expect(nativeRead).not.toHaveBeenCalled();
      expect(
        await readOwnedSentPhoto(reopened, lease, replyId, owner, nativeRead),
      ).toBe(image);
      await reopened.execute(
        'INSERT INTO conversation_deleted_artifacts (id) VALUES (?)',
        [replyId],
      );
      expect(
        await readOwnedSentPhoto(reopened, lease, replyId, owner, nativeRead),
      ).toBeUndefined();
      expect(nativeRead).toHaveBeenCalledTimes(1);

      const remove = jest.fn(
        async (
          { fileId: requested }: { fileId: string },
          allow: () => boolean,
        ) => {
          if (!allow() || requested !== fileId) return false;
          privateBytes.delete(requested);
          return true;
        },
      );
      unlocked = false;
      expect(await cleanupNextOwnedSentPhoto(reopened, owner, remove)).toBe(
        false,
      );
      expect(remove).not.toHaveBeenCalled();
      expect(privateBytes.has(fileId)).toBe(true);
      unlocked = true;
      expect(
        await cleanupNextOwnedSentPhoto(reopened, owner, async () => false),
      ).toBe(false);
      // The unlink may have succeeded when lock retires the receipt owner.
      // A later owner may acknowledge the same already-absent exact file once.
      expect(
        await cleanupNextOwnedSentPhoto(
          reopened,
          owner,
          async (pending, stillCurrent) => {
            const removed = await remove(pending, stillCurrent);
            unlocked = false;
            return removed;
          },
        ),
      ).toBe(false);
      expect(privateBytes.has(fileId)).toBe(false);
      expect(
        (
          await reopened.execute(
            'SELECT file_id FROM conversation_direct_photo_media_cleanup',
          )
        ).rows,
      ).toEqual([{ file_id: fileId }]);
      unlocked = true;
      expect(await cleanupNextOwnedSentPhoto(reopened, owner, remove)).toBe(
        true,
      );
      expect(remove).toHaveBeenCalledTimes(2);
      expect(remove).toHaveBeenLastCalledWith({ fileId }, owner);
      expect(await cleanupNextOwnedSentPhoto(reopened, owner, remove)).toBe(
        false,
      );
      expect(remove).toHaveBeenCalledTimes(2);
    } finally {
      fixture.close();
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
