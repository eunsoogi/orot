import { quarantinedHistoryFixture } from '../../aiFeatures/integration/testSupport/quarantinedHistoryFixture';
import { withoutSavedReportChecks } from '../../storage/testSupport/withoutSavedReportChecks';
import { createGeneratedReportReader } from '../readers';

/** A saved Health Summary opens in Records exactly as saved: first open and
 * reopen read no source and wait for no check, still show the body when every
 * source lookup fails, and carry no "changed" or "past result" notice. */
test('a saved Health Summary detail opens with no source lookup or check', async () => {
  const f = await quarantinedHistoryFixture();
  try {
    const data = jest.fn(async () => {
      throw new Error('source lookup failed');
    });
    const records = jest.fn(async () => {
      throw new Error('source lookup failed');
    });
    const reader = createGeneratedReportReader(f.database, { data, records });
    const row = (await reader.list()).find(item => item.id === f.saved.id)!;
    const [first, reopened] = await withoutSavedReportChecks(async () => [
      await reader.read(row, new AbortController().signal),
      await reader.read(row, new AbortController().signal),
    ]);
    expect(first).not.toBeNull();
    expect(reopened).toEqual(first);
    expect(JSON.stringify(first)).toContain(
      '심박수 128 count/min 기록이 있어요.',
    );
    // The saved evidence counts are shown as stored (not restored to zero).
    const counts = (analysis?: {
      hypotheses: readonly {
        supportingEvidence: readonly unknown[];
        contraryEvidence: readonly unknown[];
      }[];
    }) =>
      analysis?.hypotheses.map(h => [
        h.supportingEvidence.length,
        h.contraryEvidence.length,
      ]);
    expect(counts(first?.analysis)).toEqual(counts(f.saved.analysis));
    expect(counts(f.saved.analysis)?.flat().some(Boolean)).toBe(true);
    expect(data).not.toHaveBeenCalled();
    expect(records).not.toHaveBeenCalled();
    expect(JSON.stringify(first)).not.toMatch(/sourceChanged|historical/u);
  } finally {
    f.close();
  }
});
