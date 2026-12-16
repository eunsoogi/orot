import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { runLegacyMemorySweep } from '../legacyMemorySweep';
import type { NativeSettledTransaction } from '../nativeTransactionSettlement';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../protectedReadEpoch';

async function setup(path = ':memory:') {
  const sqlite = openSqliteTestDatabase(path);
  let active = true;
  let loseAtSettlement = false;
  let omitReceipt = false;
  const receipts: string[] = [];
  const commits = jest.fn();
  const terminal: NativeSettledTransaction = async (work, observe) => {
    try {
      await sqlite.database.transaction(tx =>
        work({
          ...tx,
          commit() {
            commits();
            return tx.commit();
          },
        }),
      );
      if (loseAtSettlement) active = false;
      receipts.push('committed');
      if (!omitReceipt) observe('committed');
    } catch (error) {
      receipts.push('rolled_back');
      observe('rolled_back');
      throw error;
    }
  };
  const owner = guardedNativeDatabase(sqlite.database, undefined, terminal);
  try {
    await prepareBorrowedDatabase(owner);
    await completeCanonicalLocalStorageSetup(
      owner,
      createRecordRepository(owner),
      () => true,
    );
  } catch (error) {
    sqlite.close();
    throw error;
  }
  const database = agentMemoryDatabaseFacade(owner);
  commits.mockClear();
  receipts.length = 0;
  return {
    sqlite,
    database,
    owner,
    commits,
    receipts,
    current: () => active,
    loseAfterCallback: () => {
      loseAtSettlement = true;
    },
    loseReceipt: () => {
      omitReceipt = true;
    },
  };
}

test('an empty protected sweep leaves an admitted chart epoch current', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'legacy-memory-chart-'));
  const path = join(directory, 'primary.sqlite');
  const f = await setup(path);
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let wake!: () => void;
  const readPhaseFinished = new Promise<void>(resolve => {
    wake = resolve;
  });
  let confirms = 0;
  try {
    const sweep = runLegacyMemorySweep(f.database, {
      current: f.current,
      async confirm() {
        if (++confirms === 2) {
          wake();
          await held;
        }
        return true;
      },
    });
    await Promise.race([readPhaseFinished, sweep]);
    const chart = acquireIndependentReadEpoch(f.owner);
    if (!chart) throw new Error('No protected chart admission');
    const closed = chart.beginPhysicalReader();
    if (!closed) throw new Error('No physical reader admission');
    const reader = openSqliteTestDatabase(path);
    try {
      const before = await reader.database.execute('PRAGMA data_version');
      expect(before.rows).toHaveLength(1);
      release();
      await expect(sweep).resolves.toEqual({ status: 'ready', changed: false });
      expect({
        commits: f.commits.mock.calls.length,
        current: chart.current(),
      }).toEqual({ commits: 0, current: true });
      expect(f.receipts).toEqual(['committed']);
      expect(await reader.database.execute('PRAGMA data_version')).toEqual(
        before,
      );
    } finally {
      reader.close();
      closed(true);
      chart.dispose();
    }
  } finally {
    release();
    f.sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test.each(['revoked after callback', 'missing native receipt'] as const)(
  'an empty result cannot escape an invalid settlement (%s)',
  async mode => {
    const f = await setup();
    try {
      if (mode === 'revoked after callback') f.loseAfterCallback();
      else f.loseReceipt();
      await expect(
        runLegacyMemorySweep(f.database, {
          current: f.current,
          confirm: async () => true,
        }),
      ).rejects.toThrow();
      expect(f.receipts).toEqual(['committed']);
      if (mode === 'missing native receipt')
        expect(acquireIndependentReadEpoch(f.owner)).toBeUndefined();
    } finally {
      f.sqlite.close();
    }
  },
);

test.each([true, false])(
  'a real pending-marker write, even with changed:false, stays behind the explicit protected commit (%s)',
  async allowed => {
    const f = await setup();
    try {
      await f.owner.execute(
        "INSERT INTO agent_memory_records(id, record_json) VALUES ('synthetic', '{}')",
      );
      await f.owner.execute(
        "UPDATE agent_memory_records SET recent_legacy_pending=1 WHERE id='synthetic'",
      );
      const chart = acquireIndependentReadEpoch(f.owner);
      if (!chart) throw new Error('No protected chart admission');
      try {
        let confirms = 0;
        const sweep = runLegacyMemorySweep(f.database, {
          current: f.current,
          confirm: async () => ++confirms === 1 || allowed,
        });
        if (allowed) {
          await expect(sweep).resolves.toEqual({
            status: 'ready',
            changed: false,
          });
          expect(f.commits).toHaveBeenCalledTimes(1);
        } else {
          await expect(sweep).rejects.toThrow();
          expect(f.commits).not.toHaveBeenCalled();
        }
        expect(chart.current()).toBe(false);
        expect(f.receipts).toEqual([allowed ? 'committed' : 'rolled_back']);
        const row = (
          await f.owner.execute(
            "SELECT recent_legacy_pending FROM agent_memory_records WHERE id='synthetic'",
          )
        ).rows[0];
        expect(row?.recent_legacy_pending).toBe(allowed ? 0 : 1);
      } finally {
        chart.dispose();
      }
    } finally {
      f.sqlite.close();
    }
  },
);
