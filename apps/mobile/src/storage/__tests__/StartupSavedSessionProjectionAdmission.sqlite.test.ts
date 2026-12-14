import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import { readStartupOverviewSavedSession } from '../startupOverviewSavedSession';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { startupReadGate } from '../__fixtures__/readDuringStartupWriter';

test.each([false, true])(
  'keeps dependent startup projection in one admission and refuses a retired owner (%s)',
  async retireOwner => {
    const f = openOpSqliteFileQueue();
    const raw = f.database;
    const native: NativeSettledTransaction = async (work, observe) => {
      try {
        await raw.transaction(work);
        observe('committed');
      } catch (error) {
        observe('rolled_back');
        throw error;
      }
    };
    const db = guardedNativeDatabase(raw, undefined, native);
    const signal = new AbortController();
    let current = true;
    const catalog = startupReadGate();
    const releaseCatalog = startupReadGate();
    const writer = startupReadGate();
    const releaseWriter = startupReadGate();
    let reading: ReturnType<typeof readStartupOverviewSavedSession> | undefined;
    let writing: Promise<void> | undefined;
    try {
      await db.execute(
        'CREATE TABLE conversation_active_model (singleton INT, generation INT, session_id TEXT)',
      );
      await db.execute(
        'CREATE TABLE conversation_artifact_generation (singleton INT, generation INT)',
      );
      await db.execute(
        'CREATE TABLE conversation_artifact_sessions (id TEXT, version INT, generation INT, hidden INT)',
      );
      await db.execute(
        'CREATE TABLE conversation_artifact_removed_sessions (id TEXT)',
      );
      await db.execute('CREATE TABLE synthetic_unrelated (n INT)');
      await db.execute(
        "INSERT INTO conversation_active_model VALUES (1, 7, 'synthetic')",
      );
      await db.execute(
        'INSERT INTO conversation_artifact_generation VALUES (1, 7)',
      );
      await db.execute(
        "INSERT INTO conversation_artifact_sessions VALUES ('synthetic', 3, 7, 0)",
      );
      const seen: string[] = [];
      f.delayWorker(async sql => {
        if (sql.includes('sqlite_master')) {
          seen.push('catalog');
          catalog.release();
          await releaseCatalog.reached;
        } else if (sql.includes('FROM conversation_active_model')) {
          seen.push('pointer');
        }
      });
      reading = readStartupOverviewSavedSession({
        database: db,
        isCurrentDatabase: candidate => current && candidate === db,
        signal: signal.signal,
      });
      await catalog.reached;
      writing = db.transaction(async tx => {
        writer.release();
        await releaseWriter.reached;
        await tx.execute('INSERT INTO synthetic_unrelated VALUES (1)');
      });
      if (retireOwner) current = false;
      releaseCatalog.release();
      const first = await Promise.race([
        reading.then(() => seen.slice()),
        writer.reached.then(() => seen.slice()),
      ]);
      expect(first).toEqual(retireOwner ? ['catalog'] : ['catalog', 'pointer']);
      if (retireOwner) {
        expect(await reading).toEqual({ status: 'unavailable' });
        expect(seen).toEqual(['catalog']);
      } else {
        expect(await reading).toMatchObject({
          lease: { id: 'synthetic', version: 3, generation: 7 },
        });
      }
    } finally {
      signal.abort();
      releaseCatalog.release();
      releaseWriter.release();
      await Promise.allSettled([reading, writing]);
      f.close();
    }
  },
);
