import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { readManualHistoryCandidates } from '../../../healthEvidence/manualHistoryCandidates';
import { protectedSqlRead } from '../../../storage/guardedMutationBoundary';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../../storage/protectedReadEpoch';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';

const termQuery = 'WEIGHT weight review';

test('single guarded manual-candidate read matches stock lanes, cutoffs, ties and literal LIKE over SQLite', async () => {
  const f = openOpSqliteFileQueue();
  const database = guardedNativeDatabase(f.database);
  const signal = new AbortController().signal;
  try {
    await prepareBorrowedDatabase(database);
    let nextId = 0;
    const status = { status: 'unknown' } as const;
    const baseRow = { kind: 'note', details: 'Synthetic detail' } as const;
    const writer = createManualHistoryRepository(database, {
      clock: () => '2035-02-01T00:00:00Z',
      createId: () => 'synthetic-' + String(nextId++).padStart(3, '0'),
    });
    const original = await writer.create({
      ...baseRow,
      title: 'weight superseded',
      effectiveDate: status,
    });
    await writer.correct(original.id, {
      ...baseRow,
      title: 'weight review corrected',
      effectiveDate: status,
    });
    for (let index = 0; index < 50; index++) {
      await writer.create({
        ...baseRow,
        title:
          index === 0
            ? 'Synthetic literal %_%!'
            : index === 1
              ? 'Synthetic lookalike xxa'
              : index % 4 === 0
                ? 'weight and review'
                : 'other current',
        effectiveDate:
          index % 3 ? { status: 'known', date: '2035-01-10' } : status,
      });
    }
    const writeMemory = createManualHistoryRepository(database, {
      createId: () => 'conversation-local-memory:synthetic',
    });
    await writeMemory.create({
      ...baseRow,
      title: 'weight review',
      effectiveDate: status,
    });
    const baselineQuery = jest.fn(database.execute);
    const baseline = {
      ...createManualHistoryRepository({
        transaction: database.transaction,
        execute: baselineQuery,
      }),
      listEvidenceLanes: undefined,
    };
    const compoundQuery = jest.fn(database.execute);
    const candidate = createManualHistoryRepository({
      transaction: database.transaction,
      execute: compoundQuery,
    });
    const range = {
      timeRange: {
        fromInclusive: '2035-01-10T02:00:00Z',
        toExclusive: '2035-01-11T00:00:00Z',
      },
    };
    const lease = acquireIndependentReadEpoch(database);
    if (!lease?.current()) throw Error('Missing active read owner.');
    try {
      for (const query of ['', '   ', termQuery, 'other absent weight']) {
        for (const scope of [undefined, range]) {
          baselineQuery.mockClear();
          const before = await readManualHistoryCandidates(
            baseline,
            query,
            signal,
            scope,
          );
          const recentOnly = query.trim() === '';
          expect(baselineQuery).toHaveBeenCalledTimes(recentOnly ? 1 : 4);
          compoundQuery.mockClear();
          const after = await readManualHistoryCandidates(
            candidate,
            query,
            signal,
            scope,
          );
          expect(compoundQuery).toHaveBeenCalledTimes(1);
          const [sql, bindings] = compoundQuery.mock.calls[0]!;
          expect(protectedSqlRead(sql)).toBe(true);
          if (recentOnly) {
            // No duplicate sorter and the exact original bounded SQL.
            expect(sql).toBe(baselineQuery.mock.calls[0]![0]);
            expect(sql.match(/ORDER BY/gu)).toHaveLength(1);
            expect(sql).not.toMatch(/bounded|UNION ALL/u);
          } else {
            expect(sql).toContain('UNION ALL');
          }
          expect(bindings).toEqual(
            baselineQuery.mock.calls.flatMap(
              ([, parameters]) => parameters ?? [],
            ),
          );
          expect(after).toEqual(before);
          expect(lease.current()).toBe(true);
          expect(
            after.candidates.some(
              entry =>
                entry.sourceEntryId === original.id ||
                entry.sourceEntryId.startsWith('conversation-local-memory:'),
            ),
          ).toBe(false);
          if (query === termQuery && !scope) {
            expect(after.hasMoreCandidates).toBe(true);
            expect(after.candidates).toHaveLength(40);
            expect(baselineQuery.mock.results).toHaveLength(4);
          }
        }
      }
      // Tokenization normally excludes wildcard symbols. The repository API
      // itself still has to keep literal matching and reject extra lanes.
      const escaped = await baseline.listEvidence({
        search: '%_%!',
        limit: 13,
      });
      expect(escaped).toHaveLength(1);
      expect(candidate.listEvidenceLanes).toBeDefined();
      // Extra properties from a structural caller cannot re-admit inactive rows.
      const extra = { dateStatus: undefined, includeSuperseded: true };
      expect(
        (await candidate.listEvidenceLanes!(extra, ['%_%!'])).matching,
      ).toEqual([escaped]);
      const recent = await candidate.listEvidenceLanes!(extra, []);
      expect(
        recent.recent.some(entry => entry.sourceEntryId === original.id),
      ).toBe(false);
      await expect(
        candidate.listEvidenceLanes!({}, ['one', 'two', 'three', 'four']),
      ).rejects.toThrow(RangeError);
      const sources = { sourceIds: [original.id] };
      compoundQuery.mockClear();
      const scoped = await readManualHistoryCandidates(
        candidate,
        termQuery,
        signal,
        sources,
      );
      expect(scoped.candidates).toEqual([]);
      expect(compoundQuery).not.toHaveBeenCalled();
      expect(lease.current()).toBe(true);
      await writer.create({
        ...baseRow,
        title: 'synthetic real mutation',
        effectiveDate: status,
      });
      expect(lease.current()).toBe(false);
    } finally {
      lease.dispose();
    }
  } finally {
    await f.close();
  }
});
