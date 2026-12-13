import type { SqlDatabase } from '@orot/storage';
import { createGeneratedReportReader } from '../../../generatedReports/readers';
import { readProtectedRecentMaterialPage } from '../../../generatedReports/certifiedRecentMaterialPage';
import { reopenCertifiedRecentSummary } from '../../../generatedReports/recentSummaryTap';
export async function expectSummarySelections(
  db: SqlDatabase,
  id: string,
  text: string,
  count: number,
) {
  const current = () => true;
  const signal = new AbortController().signal;
  let page = await readProtectedRecentMaterialPage(
    { database: db, isCurrent: current },
    undefined,
    { signal, isCurrent: current },
  );
  while (page.kind === 'pending') page = await page.advance();
  expect(page.rows).toHaveLength(count);
  const recent = page.rows.filter(r => r.id === id);
  expect(recent).toHaveLength(1);
  const picked = await reopenCertifiedRecentSummary(recent[0]!, current);
  const reader = createGeneratedReportReader(db, undefined, current);
  const catalog = await reader.list();
  expect(catalog).toHaveLength(count);
  const rows = catalog.filter(r => r.id === id);
  expect(rows).toHaveLength(1);
  if (picked?.origin !== 'summary') throw Error('Missing recent summary');
  expect(rows[0]!.key).toBe(picked.key);
  for (const item of [picked, rows[0]!]) {
    const detail = await reader.read(item, signal);
    expect(detail?.analysis?.savedSummary).toMatchObject({
      id,
      status: 'saved',
    });
    expect(detail?.paragraphs).toContain(text);
  }
}
