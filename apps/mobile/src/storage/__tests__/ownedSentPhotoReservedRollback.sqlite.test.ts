import { runMigrations, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { cleanupNextOwnedSentPhoto } from '../ownedSentPhotoCleanup';
import {
  adoptReservedOwnedSentPhoto,
  readOwnedSentPhoto,
  setupOwnedSentPhotoReceipts,
} from '../ownedSentPhotoReceipt';
import {
  quarantineRetiredOwnedPhotoStage,
  reserveOwnedSentPhotoStage,
  setupOwnedSentPhotoStageRecovery,
} from '../ownedSentPhotoStageRecovery';

import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import {
  photoFixtureFiles as fs,
  photoFixtureBytes,
} from '../testSupport/ownedPhotoFixtureFiles';

const exactBytes = photoFixtureBytes(syntheticDirectJPEG);
const current = () => true;
const fileId = '26600000-0000-4000-8000-000000000001';
const replyId = 'photo-reply:' + 'b'.repeat(32);
const intent = {
  fileId,
  replyId,
  writerEpoch: '26600000-0000-4000-8000-000000000002',
  expiresAtMs: 1000,
};
const reply = {
  id: replyId,
  text: 'Synthetic reply',
  createdAt: '2035-01-01T00:00:00.000Z',
};

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'photo-reserved-'));
  const dbPath = join(directory, 'photo.sqlite');
  const primary = openSqliteTestDatabase(dbPath);
  await runMigrations(primary.database);
  const storage = createConversationArtifactStorage(primary.database);
  const lease = {
    sessionId: 'synthetic-owning-session',
    version: 0,
    generation: await storage.currentGeneration(),
  };
  await storage.createSession(lease.sessionId, lease.generation);
  await setupOwnedSentPhotoReceipts(primary.database);
  await setupOwnedSentPhotoStageRecovery(primary.database);
  expect(
    await reserveOwnedSentPhotoStage(
      primary.database,
      lease,
      intent,
      800,
      current,
    ),
  ).toBe(true);
  // A real private temporary file after a real committed SQL write intent.
  // The native stage and iOS protection are synthetic boundaries in this suite.
  const path = join(directory, fileId + '.orotphoto');
  fs.writeFileSync(path, exactBytes, { flag: 'wx', mode: 0o600 });
  const discard = jest.fn(async () => {
    if (fs.existsSync(path)) fs.unlinkSync(path);
  });
  const staged = { receipt: { fileId }, discard };
  const adopt = (database: SqlDatabase, isCurrent = current) =>
    adoptReservedOwnedSentPhoto(
      database,
      lease,
      reply,
      staged,
      intent,
      () => 850,
      isCurrent,
    );
  return { primary, dbPath, lease, discard, adopt, path, directory };
}

test.each(['replayed adoption', 'commit settled before throw'] as const)(
  'never physically removes already adopted media after %s',
  async mode => {
    const f = await fixture();
    const other = openSqliteTestDatabase(f.dbPath);
    const database = f.primary.database;
    // Execute the real COMMIT before surfacing the injected uncertainty.
    const ambiguous: SqlDatabase = {
      execute: database.execute,
      transaction: operation =>
        database.transaction(tx =>
          operation({
            execute: tx.execute,
            rollback: tx.rollback,
            commit() {
              tx.commit();
              throw new Error('Synthetic commit acknowledgement failure');
            },
          }),
        ),
    };
    try {
      expect(
        await f.adopt(mode === 'replayed adoption' ? database : ambiguous),
      ).toBe(mode === 'replayed adoption');
      expect(await f.adopt(other.database)).toBe(false);
      expect(fs.existsSync(f.path)).toBe(true);
      expect(f.discard).not.toHaveBeenCalled();
      expect(
        await quarantineRetiredOwnedPhotoStage(other.database, {
          intent,
          lease: f.lease,
          isCurrent: current,
        }),
      ).toBe(false);
      const recovered = await readOwnedSentPhoto(
        other.database,
        f.lease,
        replyId,
        current,
        async receipt =>
          receipt.fileId === fileId ? fs.readFileSync(f.path) : undefined,
      );
      expect(recovered).toEqual(exactBytes);
    } finally {
      other.close();
      f.primary.close();
      rmSync(f.directory, { recursive: true, force: true });
    }
  },
);

test('a rejected stage can be cleaned only through exact retired quarantine across independent handles', async () => {
  const f = await fixture();
  const other = openSqliteTestDatabase(f.dbPath);
  try {
    const cleanup = jest.fn(
      async (receipt: { fileId: string }, allowed: () => boolean) => {
        if (receipt.fileId !== fileId || !allowed()) return false;
        fs.unlinkSync(f.path);
        return true;
      },
    );
    expect(await f.adopt(f.primary.database, () => false)).toBe(false);
    expect(f.discard).not.toHaveBeenCalled();
    expect(fs.existsSync(f.path)).toBe(true);
    const retirement = { intent, lease: f.lease, isCurrent: current };
    const queue = (selected = retirement, db = other.database) =>
      quarantineRetiredOwnedPhotoStage(db, selected);
    expect(await queue({ ...retirement, isCurrent: () => false })).toBe(false);
    expect(
      await queue({ ...retirement, lease: { ...f.lease, version: 1 } }),
    ).toBe(false);
    expect(
      await queue({ ...retirement, intent: { ...intent, expiresAtMs: 999 } }),
    ).toBe(false);

    let stillRetired = true;
    const interrupted: SqlDatabase = {
      execute: f.primary.database.execute,
      transaction: operation =>
        f.primary.database.transaction(tx =>
          operation({
            ...tx,
            async execute(query, parameters) {
              const result = await tx.execute(query, parameters);
              if (
                query.startsWith(
                  'INSERT INTO conversation_direct_photo_media_cleanup',
                )
              )
                stillRetired = false;
              return result;
            },
          }),
        ),
    };
    expect(
      await queue(
        { ...retirement, isCurrent: () => stillRetired },
        interrupted,
      ),
    ).toBe(false);
    expect(
      await cleanupNextOwnedSentPhoto(other.database, current, cleanup),
    ).toBe(false);
    expect(cleanup).not.toHaveBeenCalled();
    expect(fs.existsSync(f.path)).toBe(true);

    expect(await queue()).toBe(true);
    expect(await queue()).toBe(false);
    // Another connection may still try to adopt, but the exact SQL intent has
    // now atomically retired; raw file presence is not authority.
    expect(await f.adopt(f.primary.database)).toBe(false);
    const read = jest.fn(async () => exactBytes);
    expect(
      await readOwnedSentPhoto(
        f.primary.database,
        f.lease,
        replyId,
        current,
        read,
      ),
    ).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(
      await cleanupNextOwnedSentPhoto(other.database, () => false, cleanup),
    ).toBe(false);
    expect(fs.existsSync(f.path)).toBe(true);
    expect(
      await cleanupNextOwnedSentPhoto(other.database, current, cleanup),
    ).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(f.path)).toBe(false);
    expect(
      await cleanupNextOwnedSentPhoto(other.database, current, cleanup),
    ).toBe(false);
  } finally {
    other.close();
    f.primary.close();
    rmSync(f.directory, { recursive: true, force: true });
  }
});
