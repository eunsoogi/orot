import {
  createManualHistoryRepository,
  createRecordRepository,
  localConversationMemoryIdPrefix,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import {
  advanceRecentManualIndex,
  recentManualTable,
} from '../../storage/recentManualCatalogIndex';
import {
  readProtectedRecentMaterialPage,
  recentMaterialCursorForPageRow,
} from '../certifiedRecentMaterialPage';
import {
  loadRecentMaterial,
  type RecentMaterialLoader,
} from '../recentMaterialReader';
import { isWitnessedPage } from '../../routes/recentSavedMaterialPageTypes';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';

// Run the shipping lazy reader through the same Metro-to-Jest loader used by app-entry tests.
jest.mock('../recentMaterialReader', () =>
  (
    require('../../../test-support/loadLocalEntryPoint') as typeof import('../../../test-support/loadLocalEntryPoint')
  ).loadLocalEntryPoint('src/generatedReports/recentMaterialReader'),
);

jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const open = jest.mocked(openLocalAgentMemoryDatabase);
const isCurrent = jest.mocked(isCurrentLocalAgentMemoryDatabase);
const request = () => ({
  signal: new AbortController().signal,
  canRetry: async () => true,
  isCurrent: () => true,
});
const timestamp = '2026-11-22T11:00:00.000Z';

async function fixture(count: number) {
  const statements: string[] = [];
  const owner = openInterleavableRecentSourceDatabase(undefined, sql =>
    statements.push(sql),
  );
  const { database } = owner;
  try {
    await runMigrations(database);
    let index = 0;
    const manual = createManualHistoryRepository(database, {
      clock: () => (index % 2 ? '2026-11-22T20:00:00.000+09:00' : timestamp),
      createId: () =>
        localConversationMemoryIdPrefix + String(index++).padStart(3, '0'),
    });
    for (let i = 0; i < count; i++)
      await manual.create({
        kind: 'note',
        title: 'Synthetic note',
        details: 'Local fixture body',
        effectiveDate: { status: 'unknown' },
      });
    await completeCanonicalLocalStorageSetup(
      database,
      createRecordRepository(database),
      () => true,
    );
    let done = false;
    for (let pass = 0; pass < 10 && !done; pass++)
      await database.transaction(async tx => {
        done = await advanceRecentManualIndex(tx, () => true);
      });
    if (!done) throw new Error('Synthetic manual index did not settle.');
    return { ...owner, statements };
  } catch (error) {
    owner.close();
    throw error;
  }
}

async function complete(pending: ReturnType<RecentMaterialLoader>) {
  let page = await pending;
  if (!isWitnessedPage(page))
    throw new Error('Expected a protected material page.');
  while (page.kind === 'pending') page = await page.advance();
  expect(page.witness.isCurrent()).toBe(true);
  page.witness.requireCurrent?.();
  page.witness.dispose?.();
  return page;
}

function publishedCursor(
  page: Awaited<ReturnType<typeof complete>>,
  cursorForRow = recentMaterialCursorForPageRow,
) {
  const tail = page.rows.at(-1);
  if (!tail) throw new Error('Expected synthetic page rows.');
  const cursor = cursorForRow(tail);
  if (!cursor) throw new Error('Expected a live cursor for the page.');
  return cursor;
}

beforeEach(() => jest.resetAllMocks());

test('the same canonical owner continues four bounded pages in exact order', async () => {
  const { database, statements, close } = await fixture(75);
  open.mockResolvedValue(database);
  isCurrent.mockImplementation(candidate => candidate === database);
  try {
    const start = statements.length;
    const lengths: number[] = [];
    const ids: string[] = [];
    let before: ReturnType<typeof publishedCursor> | undefined;
    do {
      const page = await complete(loadRecentMaterial(before, request()));
      lengths.push(page.rows.length);
      ids.push(...page.rows.map(row => row.id));
      expect(JSON.stringify(page.rows)).not.toContain('Local fixture body');
      before = page.more
        ? publishedCursor(page, loadRecentMaterial.cursorForPageRow)
        : undefined;
    } while (before);
    expect(lengths).toEqual([20, 20, 20, 15]);
    expect(ids).toEqual(
      Array.from(
        { length: 75 },
        (_, i) =>
          'manual-history:' +
          localConversationMemoryIdPrefix +
          String(74 - i).padStart(3, '0'),
      ),
    );
    const reads = statements
      .slice(start)
      .filter(
        sql =>
          sql.includes('catalog_prefix') && sql.includes(recentManualTable),
      );
    expect(reads).toHaveLength(4);
    expect(
      reads.every(sql => !/payload_json|record_json|result_json/.test(sql)),
    ).toBe(true);
  } finally {
    close();
  }
});

test('an issued material continuation refuses a retired canonical owner before opening or reading', async () => {
  const { database, statements, close } = await fixture(23);
  let current: SqlDatabase | null = database;
  open.mockResolvedValue(database);
  isCurrent.mockImplementation(owner => owner === current);
  try {
    const first = await complete(loadRecentMaterial(undefined, request()));
    const before = publishedCursor(first, loadRecentMaterial.cursorForPageRow);
    const next = await complete(loadRecentMaterial(before, request()));
    expect(next.rows).toHaveLength(3);
    current = null;
    const beforeOpen = open.mock.calls.length;
    const beforeRead = statements.length;
    await expect(loadRecentMaterial(before, request())).rejects.toThrow(
      'Recent material continuation is unavailable.',
    );
    expect(open).toHaveBeenCalledTimes(beforeOpen);
    expect(statements).toHaveLength(beforeRead);
  } finally {
    close();
  }
});

test('an owner retired during the canonical open cannot start a protected page', async () => {
  const { database, statements, close } = await fixture(23);
  let current: SqlDatabase | null = database;
  open.mockResolvedValue(database);
  isCurrent.mockImplementation(owner => owner === current);
  try {
    const page = await complete(loadRecentMaterial(undefined, request()));
    const before = publishedCursor(page, loadRecentMaterial.cursorForPageRow);
    open.mockImplementationOnce(async () => {
      current = null;
      return database;
    });
    const reads = statements.length;
    await expect(loadRecentMaterial(before, request())).rejects.toThrow(
      'Recent material continuation is unavailable.',
    );
    expect(statements).toHaveLength(reads);
  } finally {
    close();
  }
});

test('a scoped read continues only in its original live scope, even on the same connection', async () => {
  const { database, statements, close } = await fixture(23);
  let live = true;
  const firstScope = { database, isCurrent: () => live };
  const nextScope = { database, isCurrent: () => true };
  try {
    const first = await complete(
      readProtectedRecentMaterialPage(firstScope, undefined, request()),
    );
    const before = publishedCursor(first);
    const next = await complete(
      readProtectedRecentMaterialPage(firstScope, before, request()),
    );
    expect(next.rows).toHaveLength(3);

    const beforeRead = statements.length;
    await expect(
      readProtectedRecentMaterialPage(nextScope, before, request()),
    ).rejects.toThrow('Recent material continuation is unavailable.');
    live = false;
    await expect(
      readProtectedRecentMaterialPage(firstScope, before, request()),
    ).rejects.toThrow('Recent material continuation is unavailable.');
    expect(statements).toHaveLength(beforeRead);

    const fresh = await complete(
      readProtectedRecentMaterialPage(nextScope, undefined, request()),
    );
    expect(fresh.rows).toEqual(first.rows);
  } finally {
    close();
  }
});
