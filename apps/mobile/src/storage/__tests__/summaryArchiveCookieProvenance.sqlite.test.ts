import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { ensureConversationArtifactSchema } from '../conversationArtifactSchemaAdmission';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

function diskFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'orot-retention-schema-'));
  const source = openSqliteTestDatabase(join(dir, 'synthetic.db'));
  const events: string[] = [];
  let hold:
    | {
        committed: ReturnType<typeof deferred>;
        ack: ReturnType<typeof deferred>;
      }
    | undefined;
  let current = true;
  let hideCookie = false;
  let transactions = 0;
  const owner = guardedNativeDatabase({
    ...source.database,
    execute(statement, bindings = []) {
      if (statement === 'PRAGMA temp_store = MEMORY')
        events.push('temp-setter');
      return hideCookie && statement === 'PRAGMA schema_version'
        ? Promise.resolve({ rows: [] })
        : source.database.execute(statement, bindings);
    },
    async transaction(operation) {
      transactions++;
      const activeHold = hold;
      hold = undefined;
      await source.database.transaction(operation);
      if (activeHold) {
        activeHold.committed.release();
        await activeHold.ack.wait;
      }
    },
  });
  const facade = agentMemoryDatabaseFacade(owner);
  return {
    owner,
    events,
    archive: () => ensureConversationArtifactSchema(facade),
    summary: () => createSymptomSummaryStorage(facade).prepareRetentionGuards(),
    cookie: async () =>
      (await owner.execute('PRAGMA schema_version')).rows[0]?.schema_version,
    cookieUnavailable: () => {
      hideCookie = true;
    },
    changeCommittedSchema: () =>
      source.database.execute(
        'CREATE TABLE unrelated_fixture_owner (id INTEGER PRIMARY KEY)',
      ),
    retire: () => {
      current = false;
    },
    count: () => transactions,
    async prepare() {
      await prepareBorrowedDatabase(owner);
      await completeCanonicalLocalStorageSetup(
        owner,
        createRecordRepository(owner),
        () => current,
      );
      events.length = 0;
    },
    holdNextAck() {
      hold = { committed: deferred(), ack: deferred() };
      return hold;
    },
    dispose() {
      source.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test.each(['archive-first', 'summary-first'] as const)(
  'a canonical archive and summary share one unchanged cookie during a held protected read (%s)',
  async order => {
    const f = diskFixture();
    await f.prepare();
    const witness = acquireIndependentReadEpoch(f.owner);
    const finish = witness?.beginPhysicalReader();
    const unsubscribe = witness?.beforeDispatch(() => {
      f.events.push('retired');
      finish?.(true);
    });
    try {
      expect(finish).toBeDefined();
      const cookie = await f.cookie();
      const count = f.count();
      if (order === 'archive-first') {
        await f.archive();
        await f.summary();
      } else {
        await f.summary();
        await f.archive();
      }
      await Promise.all([f.archive(), f.summary()]);
      expect(await f.cookie()).toBe(cookie);
      expect(f.count()).toBe(count);
      expect(f.events).toEqual([]);
      expect(witness?.current()).toBe(true);
    } finally {
      unsubscribe?.();
      finish?.(true);
      witness?.dispose();
      f.dispose();
    }
  },
);

test.each([false, true])(
  'one actual mismatch repairs both installers and waits for the receipt (retired: %s)',
  async retire => {
    const f = diskFixture();
    try {
      await f.prepare();
      const summaryGuard = 'summary_source_deleted_health_observation';
      const archiveGuard = 'conversation_tool_session_removed';
      await f.owner.execute('DROP TRIGGER ' + summaryGuard);
      await f.owner.execute('DROP TRIGGER ' + archiveGuard);
      const count = f.count();
      const held = f.holdNextAck();
      let finished = 0;
      const pair = Promise.all(
        [f.archive(), f.summary()].map(operation =>
          operation.finally(() => {
            finished++;
          }),
        ),
      );
      // Attach a handler before deliberately retiring the initial owner.
      pair.catch(() => undefined);
      await held.committed.wait;
      try {
        expect(finished).toBe(0);
        expect(f.count()).toBe(count + 1);
        expect(f.events).toEqual(['temp-setter']);
        if (retire) f.retire();
      } finally {
        held.ack.release();
      }
      if (retire) {
        await expect(pair).rejects.toThrow('owner retired');
        await expect(f.archive()).rejects.toThrow('owner retired');
      } else {
        await pair;
        const result = await f.owner.execute(
          "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (?, ?) ORDER BY name",
          [summaryGuard, archiveGuard],
        );
        expect(result.rows.map(row => row.name)).toEqual([
          archiveGuard,
          summaryGuard,
        ]);
        await Promise.all([f.archive(), f.summary()]);
        expect(f.count()).toBe(count + 1);
      }
    } finally {
      f.dispose();
    }
  },
);

test('an absent cookie never serves the old proof or dispatches schema writes', async () => {
  const f = diskFixture();
  try {
    await f.prepare();
    const count = f.count();
    f.cookieUnavailable();
    await expect(f.summary()).rejects.toThrow('version is unavailable');
    await expect(f.archive()).rejects.toThrow('version is unavailable');
    expect(f.count()).toBe(count);
    expect(f.events).toEqual([]);
  } finally {
    f.dispose();
  }
});

test('a cookie changed after physical commit cannot adopt the later schema', async () => {
  const f = diskFixture();
  try {
    await f.prepare();
    await f.owner.execute('DROP TRIGGER conversation_tool_session_removed');
    const held = f.holdNextAck();
    const first = f.archive();
    first.catch(() => undefined);
    await held.committed.wait;
    try {
      // Model an out-of-band schema change at the driver receipt boundary.
      // The receipt must still match the cookie read inside the transaction.
      await f.changeCommittedSchema();
    } finally {
      held.ack.release();
    }
    await expect(first).rejects.toThrow('schema changed during setup');
    const count = f.count();
    await Promise.all([f.archive(), f.summary()]);
    expect(f.count()).toBe(count + 1);
  } finally {
    f.dispose();
  }
});
