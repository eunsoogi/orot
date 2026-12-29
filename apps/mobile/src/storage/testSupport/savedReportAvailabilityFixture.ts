import type { SqlDatabase } from '@orot/storage';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { tapCatalogRow } from '../../generatedReports/retainedReportTap';
import { canRemoveCatalogRow } from '../../generatedReports/otherCatalogExclusions';
import { readCatalog } from '../../generatedReports/catalog';
import { readIndexedRecentSummary } from '../../generatedReports/indexedRecentCatalogPrefixes';
import type { GeneratedReportRow } from '../../generatedReports/types';
import {
  advanceRecentSummaryIndex,
  installRecentSummaryIndex,
  recentSummaryFill,
} from '../recentSummaryCatalogIndex';
import { openSavedSummaryParent } from '../../aiFeatures/integration/openSavedGeneratedParent';

export const availabilityCases = [
  'intact',
  'period-only',
  'receipt',
  'time-mismatch',
  'mark-without-receipt',
  'rewrite',
] as const;
export type AvailabilityCase = (typeof availabilityCases)[number];
export const shouldOpen = (state: AvailabilityCase) =>
  ['intact', 'period-only', 'receipt'].includes(state);

/** Synthetic mutations only: these rows are not known to occur on a device. */
export async function setSavedReportState(
  database: SqlDatabase,
  id: string,
  family: 'daily' | 'standalone',
  state: AvailabilityCase,
) {
  if (state === 'intact') return;
  const mark = () =>
    database.execute(
      'INSERT OR IGNORE INTO conversation_invalid_summaries VALUES (?)',
      [id],
    );
  const receipt = () =>
    database.execute(
      "INSERT OR IGNORE INTO saved_report_source_edits VALUES ('generated_summary', ?, 1)",
      [id],
    );
  const quarantine = () =>
    database.execute(
      "INSERT OR REPLACE INTO summary_period_policy (summary_id,status) VALUES (?, 'quarantined')",
      [id],
    );
  if (state === 'period-only') {
    await quarantine();
    return;
  }
  if (state === 'receipt') {
    await receipt();
    await mark();
    return;
  }
  if (state === 'time-mismatch') {
    // Change the field this family ACTUALLY persists. A synthetic positive receipt isolates the timestamp check.
    await database.execute(
      'UPDATE symptom_summary_runs SET result_json=json_set(result_json,?,?) WHERE id=?',
      [
        family === 'daily' ? '$.report.generatedAt' : '$.createdAt',
        family === 'daily'
          ? '2035-01-01T12:02:00Z'
          : '2026-10-05T01:00:00.000Z',
        id,
      ],
    );
    await quarantine();
    await receipt();
    await mark();
    return;
  }
  if (state === 'rewrite') {
    await database.execute(
      'UPDATE symptom_summary_runs SET result_json=json_set(result_json,?,?) WHERE id=?',
      [
        family === 'daily'
          ? '$.report.observations[0].text'
          : '$.analysis.hypotheses[0].summary',
        'Rewritten synthetic report body',
        id,
      ],
    );
    return;
  }
  await mark();
  // Remove ONLY the synthetic target's existing witness(es), not neighboring rows.
  await database.execute(
    'DELETE FROM saved_report_source_edits WHERE report_id=?',
    [id],
  );
  if (family === 'daily')
    await database.execute(
      'DELETE FROM daily_report_historical_bodies WHERE run_id=?',
      [id],
    );
  else
    await database.execute(
      'DELETE FROM standalone_summary_body_receipts WHERE summary_id=?',
      [id],
    );
}

export async function savedBodies(database: SqlDatabase) {
  return (
    await database.execute('SELECT * FROM symptom_summary_runs ORDER BY id')
  ).rows;
}

export async function readReportAvailability(
  database: SqlDatabase,
  id: string,
  text: string,
) {
  const data = jest.fn(async () => {
    throw new Error('A saved display cannot open generation data');
  });
  const records = jest.fn();
  const reader = createGeneratedReportReader(
    database,
    { data, records },
    () => true,
  );
  const row = (await reader.list()).find(item => item.id === id);
  if (!row) throw new Error(`Synthetic report not listed: ${id}`);
  const opened: GeneratedReportRow[] = [];
  await tapCatalogRow(
    row,
    async () => reader,
    () => true,
    item => {
      opened.push(item);
    },
    () => {},
    () => true,
  );
  // Read the actual tapped row even when list metadata says unavailable.
  const detail = await reader.read(
    opened[0]!,
    new AbortController().signal,
    undefined,
    undefined,
    true,
  );
  const parent = await openSavedSummaryParent(database, id);
  await database.transaction(installRecentSummaryIndex);
  await database.transaction(async tx => {
    await advanceRecentSummaryIndex(tx, () => true);
  });
  expect(
    (await database.execute(`SELECT ready FROM ${recentSummaryFill}`)).rows,
  ).toEqual([{ ready: 1 }]);
  const stock = await readCatalog(database, undefined, true, undefined, 100, {
    useRecentIndexes: false,
  });
  let indexed: Awaited<ReturnType<typeof readCatalog>> = [];
  await database.transaction(async tx => {
    const tables = new Set(
      (
        await tx.execute("SELECT name FROM sqlite_master WHERE type='table'")
      ).rows.map(table => table.name),
    );
    const actualPrefix = await readIndexedRecentSummary(
      tx,
      tables,
      undefined,
      100,
      () => true,
    );
    expect(actualPrefix).toBeDefined();
    indexed = await readCatalog(tx, undefined, true, undefined, 100, {
      useRecentIndexes: true,
    });
    expect(indexed.some(item => item.id === id)).toBe(
      actualPrefix?.some(item => item.id === id),
    );
  });
  expect(data).not.toHaveBeenCalled();
  expect(records).not.toHaveBeenCalled();
  const serialized = JSON.stringify(detail);
  return {
    recordsReadable: !row.unavailable,
    detailOriginal: serialized.includes(text),
    detailRewrite: serialized.includes('Rewritten synthetic report body'),
    detailClosed: !detail,
    parentOriginal: JSON.stringify(parent).includes(text),
    parentRewrite: JSON.stringify(parent).includes(
      'Rewritten synthetic report body',
    ),
    parentClosed: parent.status !== 'available',
    recentStock: stock.some(item => item.id === id),
    recentIndexed: indexed.some(item => item.id === id),
    deletable: canRemoveCatalogRow(row),
  };
}
