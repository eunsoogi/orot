import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { cleanupNextOwnedSentPhoto } from '../ownedSentPhotoCleanup';
import {
  adoptReservedOwnedSentPhoto,
  readOwnedSentPhoto,
  setupOwnedSentPhotoReceipts,
} from '../ownedSentPhotoReceipt';
import {
  queueOneExpiredOwnedPhotoStage,
  reserveOwnedSentPhotoStage,
  setupOwnedSentPhotoStageRecovery,
} from '../ownedSentPhotoStageRecovery';

const epoch = '10000000-0000-4000-8000-000000000000';
const alternate = '20000000-0000-4000-8000-000000000000';
const seq = (value: string, writerEpoch = epoch) => ({
  replyId: 'photo-reply:' + value.repeat(32),
  fileId: '30000000-0000-4000-8000-00000000000' + value,
  writerEpoch,
  expiresAtMs: 1000,
});
const current = () => true;

test('a crash after protected staging never publishes the orphan and only a retired exact writer can queue cleanup', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orot-staged-photo-crash-'));
  const path = join(root, 'photo.sqlite');
  let fixture = openSqliteTestDatabase(path);
  try {
    await runMigrations(fixture.database);
    const storage = createConversationArtifactStorage(fixture.database);
    const generation = await storage.currentGeneration();
    const lease = { sessionId: 'owned', version: 0, generation };
    await storage.createSession('owned', generation);
    await setupOwnedSentPhotoReceipts(fixture.database);
    await setupOwnedSentPhotoStageRecovery(fixture.database);
    const absent = seq('1');
    const orphan = seq('2');
    const committed = seq('3');
    const foreign = seq('4', alternate);
    const held = seq('5');
    const bytes = new Set([orphan.fileId, committed.fileId, foreign.fileId]);
    expect(
      await reserveOwnedSentPhotoStage(
        fixture.database,
        { ...lease, version: 1 },
        held,
        800,
        current,
      ),
    ).toBe(false);
    expect(
      await reserveOwnedSentPhotoStage(
        fixture.database,
        lease,
        held,
        1000,
        current,
      ),
    ).toBe(false);
    for (const intent of [absent, orphan, committed, foreign]) {
      expect(
        await reserveOwnedSentPhotoStage(
          fixture.database,
          lease,
          intent,
          800,
          current,
        ),
      ).toBe(true);
    }
    const commit = (
      db: typeof fixture.database,
      target: typeof committed,
      discard = jest.fn(async () => {}),
      expected = target,
      time: () => number = () => 900,
    ) => {
      // Carry a legacy discard spy deliberately; the reserved API may not use it.
      const staged = { receipt: { fileId: target.fileId }, discard };
      return adoptReservedOwnedSentPhoto(
        db,
        lease,
        {
          id: target.replyId,
          text: 'Synthetic terminal answer',
          createdAt: '2026-11-26T08:00:00.000Z',
        },
        staged,
        expected,
        time,
        current,
      );
    };
    expect(
      await commit(fixture.database, committed, undefined, {
        ...committed,
        writerEpoch: alternate,
      }),
    ).toBe(false);
    expect(
      await commit(
        fixture.database,
        committed,
        undefined,
        committed,
        () => 1000,
      ),
    ).toBe(false);
    let now = 900;
    const before = fixture.database;
    const expiredWhileWriting = {
      ...before,
      transaction: (operation: Parameters<typeof before.transaction>[0]) =>
        before.transaction(tx =>
          operation({
            ...tx,
            async execute(sql, params) {
              const value = await tx.execute(sql, params);
              if (sql.startsWith('INSERT INTO conversation_direct_photo_media'))
                now = 1000;
              return value;
            },
          }),
        ),
    };
    const discarded = jest.fn(async () => {});
    expect(
      await commit(
        expiredWhileWriting,
        committed,
        discarded,
        committed,
        () => now,
      ),
    ).toBe(false);
    expect(discarded).not.toHaveBeenCalled();
    expect(
      (
        await before.execute(
          'SELECT file_id FROM conversation_owned_photo_stage_intents WHERE file_id = ?',
          [committed.fileId],
        )
      ).rows,
    ).toEqual([{ file_id: committed.fileId }]);
    expect(
      (
        await before.execute(
          'SELECT file_id FROM conversation_direct_photo_media',
        )
      ).rows,
    ).toEqual([]);
    expect(await commit(fixture.database, committed)).toBe(true);
    expect(
      (
        await before.execute(
          'SELECT file_id FROM conversation_owned_photo_stage_intents WHERE file_id = ?',
          [committed.fileId],
        )
      ).rows,
    ).toEqual([]);
    fixture.close();
    fixture = openSqliteTestDatabase(path);
    const db = fixture.database;
    const read = jest.fn(async () => 'synthetic-photo');
    expect(
      await readOwnedSentPhoto(db, lease, orphan.replyId, current, read),
    ).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    const permit = { writerEpoch: epoch, current };
    expect(await queueOneExpiredOwnedPhotoStage(db, permit, 999)).toBe(false);
    expect(
      await queueOneExpiredOwnedPhotoStage(
        db,
        { ...permit, current: () => false },
        1000,
      ),
    ).toBe(false);
    expect(await queueOneExpiredOwnedPhotoStage(db, permit, 1000)).toBe(true);
    expect(await queueOneExpiredOwnedPhotoStage(db, permit, 1000)).toBe(true);
    expect(await queueOneExpiredOwnedPhotoStage(db, permit, 1000)).toBe(false);
    const rejected = jest.fn(async () => {});
    expect(await commit(db, orphan, rejected)).toBe(false);
    expect(rejected).not.toHaveBeenCalled();
    const remove = jest.fn(
      async ({ fileId }: { fileId: string }, allowed: () => boolean) => {
        if (!allowed()) return false;
        bytes.delete(fileId);
        return true;
      },
    );
    expect(await cleanupNextOwnedSentPhoto(db, current, remove)).toBe(true);
    expect(await cleanupNextOwnedSentPhoto(db, current, remove)).toBe(true);
    expect(await cleanupNextOwnedSentPhoto(db, current, remove)).toBe(false);
    expect(await commit(db, orphan, rejected)).toBe(false);
    expect(rejected).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([receipt]) => receipt.fileId)).toEqual([
      absent.fileId,
      orphan.fileId,
    ]);
    expect(bytes).toEqual(new Set([committed.fileId, foreign.fileId]));
    expect(
      await readOwnedSentPhoto(db, lease, committed.replyId, current, read),
    ).toBe('synthetic-photo');
  } finally {
    fixture.close();
    rmSync(root, { recursive: true, force: true });
  }
});
