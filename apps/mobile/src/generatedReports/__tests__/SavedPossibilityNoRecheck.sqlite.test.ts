import { closeSummaryStatements } from '../../storage/conversationSourceWithdrawals';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { withoutSavedReportChecks } from '../../storage/testSupport/withoutSavedReportChecks';
import { createGeneratedReportReader } from '../readers';

/** A saved Disease Possibility report opens in Records, and reopens from its
 * Memory bookmark, exactly as saved: no source is restored, re-read or
 * reviewed. A change marked after saving shows no warning and keeps the body
 * and the bookmark action. */
test('a saved Disease Possibility detail and bookmark open with no source restore or check', async () => {
  const f = await setup(':memory:');
  try {
    const analysis = {
      hypotheses: f.saved.analysis.hypotheses.map(item => ({
        ...item,
        title: 'Synthetic possibility',
        summary: 'Synthetic comparison of supported possibilities.',
        uncertainty: 'Synthetic uncertainty, not a diagnosis.',
      })),
    };
    const id = 'original';
    await f.summaryStorage.append({ ...f.saved, id, analysis });
    const data = jest.fn(async () => {
      throw new Error('source lookup failed');
    });
    const reader = createGeneratedReportReader(f.db, {
      data,
      records: async () => f.repository,
    });
    const row = (await reader.list()).find(item => item.id === id)!;
    expect(row.kind).toBe('possibilities');
    const open = () =>
      withoutSavedReportChecks(() =>
        reader.read(row, new AbortController().signal),
      );
    const first = await open();
    expect(first?.paragraphs).toContain(
      'Synthetic comparison of supported possibilities.',
    );
    expect(first?.warning).toBeUndefined();
    expect(first?.bookmarkOriginal).toBeDefined();
    expect(await first!.bookmarkOriginal!(() => true)).toBe(true);
    const bookmark = () =>
      withoutSavedReportChecks(() =>
        reader.readBookmarkedDiseasePossibilities!(id, () => true),
      );
    expect((await bookmark())?.paragraphs).toEqual(first?.paragraphs);

    // A source change marked after saving: shown as saved, with no notice.
    for (const statement of closeSummaryStatements(`SELECT '${id}' AS id`))
      await f.db.execute(statement);
    // The list read again keeps the row available, with its bookmark action.
    const relisted = (await reader.list()).find(item => item.id === id)!;
    expect(relisted.unavailable).toBe(false);
    const changed = await withoutSavedReportChecks(() =>
      reader.read(relisted, new AbortController().signal),
    );
    expect(changed?.paragraphs).toEqual(first?.paragraphs);
    expect(changed?.warning).toBeUndefined();
    expect(changed?.bookmarkOriginal).toBeDefined();
    expect((await bookmark())?.paragraphs).toEqual(first?.paragraphs);
    expect(data).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
