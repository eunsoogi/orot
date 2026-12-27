import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { readProtectedRecentMaterialPage } from '../certifiedRecentMaterialPage';
import { selectedRecentSummary } from '../catalogRowOwner';
import { reopenCertifiedRecentSummary } from '../recentSummaryTap';
import { standaloneHealthSummaryFixture } from '../testSupport/standaloneHealthSummaryFixture';

jest.mock('../../encounterReview/localEncounterProtection');

test('a painted summary can be selected from a later Records tab epoch, but not after exact revision ABA', async () => {
  const f = await standaloneHealthSummaryFixture();
  let sameDatabase = true;
  let tab = 1;
  const signal = new AbortController().signal;
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => true);
  try {
    let page = await readProtectedRecentMaterialPage(
      { database: f.protectedDatabase, isCurrent: () => sameDatabase },
      undefined,
      { signal, isCurrent: () => tab === 1 },
    );
    while (page.kind === 'pending') page = await page.advance();
    const row = page.rows.find(r => r.key === f.row.key)!;
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty('removalVersion');
    expect(
      await reopenCertifiedRecentSummary(row, () => tab === 1),
    ).toBeDefined();

    tab = 3;
    expect(page.witness.isCurrent()).toBe(false);
    const selected = await reopenCertifiedRecentSummary(row, () => tab === 3);
    expect(selected).toBeDefined();
    const proof = selectedRecentSummary(selected!);
    expect(proof?.database).toBe(f.protectedDatabase);
    expect(await proof?.verify(() => true)).toBe(true);
    const [original] = (
      await f.database.execute(
        'SELECT model_name FROM symptom_summary_runs WHERE id=?',
        [f.row.id],
      )
    ).rows;
    await f.database.execute(
      'UPDATE symptom_summary_runs SET model_name=? WHERE id=?',
      ['synthetic-replacement', f.row.id],
    );
    await f.database.execute(
      'UPDATE symptom_summary_runs SET model_name=? WHERE id=?',
      [original!.model_name as string, f.row.id],
    );
    expect(await proof?.verify(() => true)).toBe(false);
    expect(await proof?.verify(() => true, 'display')).toBe(false);
    expect(await reopenCertifiedRecentSummary(row, () => true)).toBeUndefined();

    sameDatabase = false;
    expect(await proof?.verify(() => true, 'display')).toBe(false);
    expect(await reopenCertifiedRecentSummary(row, () => true)).toBeUndefined();
  } finally {
    f.close();
    jest.resetAllMocks();
  }
});

/** Read failures after an admitted selection are retryable only while the
 * exact owner and protected generation remain current. Taps and removal
 * verification still fail closed without navigating or authorizing a write. */
test('distinguishes a current display read failure from retired or non-display verification', async () => {
  const f = await standaloneHealthSummaryFixture();
  let protectedCurrent = true;
  let active = true;
  const current = () => active;
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => protectedCurrent);
  try {
    let page = await readProtectedRecentMaterialPage(
      { database: f.protectedDatabase, isCurrent: current },
      undefined,
      { signal: new AbortController().signal, isCurrent: current },
    );
    while (page.kind === 'pending') page = await page.advance();
    const row = page.rows.find(r => r.key === f.row.key)!;
    const failure = new Error('Synthetic SQLite read failure');
    const tx = jest.spyOn(f.database, 'transaction');
    tx.mockRejectedValueOnce(failure);
    expect(await reopenCertifiedRecentSummary(row, current)).toBeUndefined();
    const selected = await reopenCertifiedRecentSummary(row, current);
    const proof = selected && selectedRecentSummary(selected);
    expect(proof).toBeDefined();
    if (!proof) throw Error('Missing selected report proof');
    const display = () => proof.verify(current, 'display');
    tx.mockRejectedValueOnce(failure);
    await expect(proof.verify(current)).resolves.toBe(false);
    tx.mockRejectedValueOnce(failure);
    await expect(display()).rejects.toBe(failure);
    await expect(display()).resolves.toBe(true);
    tx.mockImplementationOnce(async () => {
      protectedCurrent = false;
      throw failure;
    });
    await expect(display()).resolves.toBe(false);
    protectedCurrent = true;
    tx.mockImplementationOnce(async () => {
      active = false;
      throw failure;
    });
    await expect(display()).resolves.toBe(false);
  } finally {
    f.close();
    jest.restoreAllMocks();
    jest.resetAllMocks();
  }
});
