import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { savedHealthPattern as pattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { createGeneratedReportReader } from '../readers';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';
import { canRemoveCatalogRow } from '../otherCatalogExclusions';
import { verifyListedReport } from '../retainedReportTap';
import { generatedReportCopy } from '../text';

type Archive = Awaited<ReturnType<typeof setup>>;
const same = {
  ...pattern,
  status: 'no-meaningful-difference' as const,
  presentation: 'no-meaningful-difference' as const,
  outcomeDifference: 0,
  upper: pattern.lower,
};
const owner = { current: () => true, confirmProtected: async () => true };
const save = (f: Archive, id: string, noDifference = false) =>
  f.save(id, {
    healthPattern: noDifference ? same : pattern,
    sources: [f.personal],
    citations: [f.personal.reference],
  });

async function catalog(f: Archive) {
  const reader = createGeneratedReportReader(
    f.db,
    undefined,
    db => db === f.db,
  );
  const row = (await reader.list()).find(
    candidate => candidate.id === 'pattern',
  );
  if (!row) throw new Error('No saved comparison in the catalog');
  return { reader, row };
}

test('both lists find prior saved comparisons without rewriting them or revealing their content', async () => {
  const f = await setup(':memory:');
  try {
    await save(f, 'pattern');
    await save(f, 'same', true);
    await f.save('ordinary');
    await f.save('possibility', { entryIntent: 'possibilities' });
    const snapshot = () =>
      f.db.execute(
        'SELECT id,result_json FROM conversation_artifacts ORDER BY id',
      );
    const before = await snapshot();
    for (const list of [listGeneratedReports, listRecentMaterial]) {
      const rows = await list(f.db);
      expect(rows.map(row => row.id)).toEqual([
        'same',
        'possibility',
        'pattern',
      ]);
      for (const id of ['pattern', 'same']) {
        expect(rows.find(row => row.id === id)).toEqual({
          key: 'conversation:' + id,
          id,
          origin: 'conversation',
          kind: 'health_pattern',
          createdAt: date,
          unavailable: false,
        });
      }
    }
    expect(await snapshot()).toEqual(before);
    expect(generatedReportCopy.health_pattern).toBe('건강 패턴 찾기');
    const { reader, row } = await catalog(f);
    expect(await verifyListedReport(f.db, row, owner.current)).toBe(true);
    for (const listed of [
      row,
      (await listRecentMaterial(f.db)).find(item => item.id === row.id),
    ]) {
      if (!listed || listed.origin === 'memory')
        throw new Error('Missing report');
      const detail = await reader.read(listed, new AbortController().signal);
      expect(detail).toEqual({
        healthPattern: pattern,
        paragraphs: [],
        savedReportCreatedAt: date,
        conversationSources: {
          target: {
            sessionId: 'selected',
            sessionVersion: 0,
            turnId: 'pattern',
            createdAt: date,
          },
          citations: (await f.display(['pattern'])).map(view =>
            view?.status === 'complete' ? view.savedCitations?.[0] : undefined,
          ),
        },
      });
    }
  } finally {
    f.close();
  }
});

test('paging mixed kinds at identical times returns every row exactly once', async () => {
  const f = await setup(':memory:');
  try {
    const ids = Array.from(
      { length: 24 },
      (_, i) => 'row-' + String(i).padStart(2, '0'),
    );
    for (const [index, id] of ids.entries()) {
      if (index % 2) await save(f, id);
      else await f.save(id, { entryIntent: 'possibilities' });
    }
    for (const list of [listRecentMaterial, listGeneratedReports]) {
      const first = await list(f.db);
      expect(first).toHaveLength(20);
      const next = await list(f.db, first.at(-1));
      expect([...first, ...next].map(row => row.id)).toEqual(
        [...ids].reverse(),
      );
    }
  } finally {
    f.close();
  }
});

test('deleting a comparison keeps the question, other results and stored observations', async () => {
  const f = await setup(':memory:');
  try {
    await save(f, 'pattern');
    await save(f, 'other', true);
    const { row } = await catalog(f);
    const before = await f.db.execute('SELECT * FROM health_observations');
    expect(canRemoveCatalogRow(row)).toBe(true);
    const remove = await prepareConversationCatalogRemoval(f.db, row, owner);
    expect(await remove?.()).toBe(true);
    expect(await remove?.()).toBe(false);
    expect((await listRecentMaterial(f.db)).map(r => r.id)).toEqual(['other']);
    expect((await listGeneratedReports(f.db)).map(r => r.id)).toEqual([
      'other',
    ]);
    expect((await f.display(['pattern']))[0]).toMatchObject({
      status: 'authored',
      question: 'Synthetic question',
    });
    expect(await f.db.execute('SELECT * FROM health_observations')).toEqual(
      before,
    );
  } finally {
    f.close();
  }
});

test('a hidden conversation retires old taps and confirmation even after undo', async () => {
  const f = await setup(':memory:');
  try {
    await save(f, 'pattern');
    const { reader, row } = await catalog(f);
    const remove = await prepareConversationCatalogRemoval(f.db, row, owner);
    expect(remove).toBeDefined();
    const wrong = { ...row, kind: 'possibilities' as const };
    expect(await reader.read(wrong, new AbortController().signal)).toBeNull();
    expect(
      await prepareConversationCatalogRemoval(f.db, wrong, owner),
    ).toBeUndefined();
    const receipt = await f.storage.hideSession('selected', 0);
    if (!receipt) throw new Error('Missing hide receipt');
    expect(await listRecentMaterial(f.db)).toEqual([]);
    expect(await listGeneratedReports(f.db)).toEqual([]);
    await f.storage.undoHiddenSession('selected', receipt);
    expect(await remove?.()).toBe(false);
    expect(await verifyListedReport(f.db, row, owner.current)).toBe(false);
    expect(await reader.read(row, new AbortController().signal)).toBeNull();
    const fresh = await catalog(f);
    expect(
      await fresh.reader.read(fresh.row, new AbortController().signal),
    ).toMatchObject({
      healthPattern: pattern,
    });
  } finally {
    f.close();
  }
});
