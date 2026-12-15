import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { requestRecentSavedMaterialPage } from '../requestRecentSavedMaterialPage';
import { loadRecentSourceStorage } from '../recentSourceStorage';
import {
  loadRecentSourceMaterial,
  type RecentMediaRow,
} from '../recentSourceReader';

jest.mock('../recentSourceStorage', () => ({
  loadRecentSourceStorage: jest.fn(),
}));

function hold() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

const source = {
  id: 'same-indexed-id',
  sourceKind: 'medical_document' as const,
  ingestedAt: '2026-12-13T05:00:00.000Z',
  provenance: { origin: 'imported' as const, sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' as const },
};

test.each([
  'before-query',
  'after-commit',
  'same-owner',
  'stale-cursor',
  'changed-during-open',
  'same-owner-cursor',
  'forged-cursor',
] as const)(
  'stock indexed media owner with distinct real SQLite handles: %s',
  async boundary => {
    const old = openSqliteTestDatabase(':memory:');
    const next = openSqliteTestDatabase(':memory:');
    const entered = hold();
    const resume = hold();
    let oldReads = 0;
    let nextReads = 0;
    let holdOpen = false;
    let opens = 0;
    const owner: SqlDatabase = {
      ...old.database,
      transaction: run =>
        old.database.transaction(async tx => {
          if (boundary === 'before-query') {
            entered.release();
            await resume.wait;
          }
          await run({
            ...tx,
            execute: (...args) => {
              oldReads++;
              return tx.execute(...args);
            },
          });
          if (boundary === 'after-commit') {
            tx.commit();
            entered.release();
            await resume.wait;
          }
        }),
    };
    const successor: SqlDatabase = {
      ...next.database,
      transaction: run =>
        next.database.transaction(tx =>
          run({
            ...tx,
            execute: (...args) => {
              nextReads++;
              return tx.execute(...args);
            },
          }),
        ),
    };
    let current = owner;
    try {
      for (const { database } of [old, next]) {
        await prepareBorrowedDatabase(database);
        const repo = createRecordRepository(database);
        await repo.put('source_record', {
          ...source,
          title: database === old.database ? 'old record' : 'new record',
        });
        if (database === next.database)
          await repo.put('source_record', {
            ...source,
            id: 'successor-only',
            title: 'new older row',
            ingestedAt: '2026-12-12T05:00:00.000Z',
          });
      }
      jest.mocked(loadRecentSourceStorage).mockResolvedValue({
        openLocalAgentMemoryDatabase: async () => {
          opens++;
          if (holdOpen) {
            entered.release();
            await resume.wait;
          }
          return current;
        },
        isCurrentLocalAgentMemoryDatabase: candidate => candidate === current,
      } as Awaited<ReturnType<typeof loadRecentSourceStorage>>);

      if (
        [
          'stale-cursor',
          'changed-during-open',
          'same-owner-cursor',
          'forged-cursor',
        ].includes(boundary)
      ) {
        await createRecordRepository(old.database).put('source_record', {
          ...source,
          id: 'same-owner-older',
          title: 'old older row',
          ingestedAt: '2026-12-12T05:00:00.000Z',
        });
        const oldRows = await loadRecentSourceMaterial();
        expect(oldRows.map(row => row.title)).toEqual([
          'old record',
          'old older row',
        ]);
        const prefix = [oldRows[0]!];
        const published = { current: prefix as readonly RecentMediaRow[] };
        const setRows = jest.fn();
        const setState = jest.fn();
        const refuse = jest.fn();
        const ports = {
          captureCurrent: () => () => true,
          canAccess: () => true,
          load: loadRecentSourceMaterial,
          refuse,
          forgetWitnesses: jest.fn(),
          pending: { current: null },
          generation: { current: 0 },
          witnesses: { current: new Map() },
          published,
          setRows,
          setMore: jest.fn(),
          setState,
        };
        oldReads = 0;
        opens = 0;
        if (boundary === 'stale-cursor') current = successor;
        if (boundary === 'changed-during-open') holdOpen = true;
        const request = requestRecentSavedMaterialPage<RecentMediaRow>(
          ports,
          boundary === 'forged-cursor' ? { ...oldRows[0]! } : oldRows[0],
        );
        if (holdOpen) {
          await entered.wait;
          current = successor;
          holdOpen = false;
          resume.release();
        }
        if (boundary === 'same-owner-cursor') {
          expect(await request).toBe(true);
          expect(oldReads).toBe(1);
          expect(published.current.map(row => row.title)).toEqual([
            'old record',
            'old older row',
          ]);
          expect(setState).toHaveBeenLastCalledWith('ready');
        } else {
          expect(await request).toBe(false);
          expect(oldReads).toBe(0);
          expect(nextReads).toBe(0);
          expect(published.current).toBe(prefix);
          expect(setRows).not.toHaveBeenCalled();
          if (boundary === 'changed-during-open') {
            expect(opens).toBe(1);
            expect(setState).toHaveBeenLastCalledWith('failed');
          } else {
            expect(opens).toBe(0);
            expect(refuse).toHaveBeenCalledTimes(1);
          }
          if (boundary !== 'forged-cursor')
            expect(
              (await loadRecentSourceMaterial()).map(row => row.title),
            ).toEqual(['new record', 'new older row']);
        }
        return;
      }
      const load = loadRecentSourceMaterial();
      if (boundary === 'same-owner') {
        expect((await load).map(row => row.title)).toEqual(['old record']);
        expect(oldReads).toBe(1);
      } else {
        const denied = load.catch((error: unknown) => error);
        await entered.wait;
        current = successor;
        resume.release();
        expect(await denied).toMatchObject({
          message: 'Recent sources are unavailable.',
        });
        expect(oldReads).toBe(boundary === 'before-query' ? 0 : 1);
        expect(nextReads).toBe(0);
        expect(
          (await loadRecentSourceMaterial()).map(row => row.title),
        ).toEqual(['new record', 'new older row']);
      }
    } finally {
      resume.release();
      old.close();
      next.close();
    }
  },
);
