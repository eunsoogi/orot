import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { savedReportAccessWithdrawnBatch } from '../savedReportDisplayAccess';
import {
  savedAnswer,
  type withSavedReports,
} from './savedReportsOverOneRecord';
import { generated, type Fixture } from './savedResearchOverOneRecord';

type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
type Source = ReturnType<typeof generated>;

// The newest report by ID, so that At a Glance shows it.
export const directReports = ['yields-possibility', 'built-answer'];

/** Reports built directly on `source`, and one that is built on a report. */
export async function saveReportsOn(f: Fixture, source: Source) {
  const built = { sources: [source], citations: [source.reference] };
  await f.save('yields-possibility', {
    ...built,
    answer: savedAnswer,
    entryIntent: 'possibilities',
  });
  await f.save('built-answer', { ...built, answer: savedAnswer });
  await f.summaryStorage.append({
    ...f.saved,
    id: 'direct-summary',
    sources: [source],
    analysis: {
      ...f.saved.analysis,
      hypotheses: f.saved.analysis.hypotheses.map(section => ({
        ...section,
        summary: 'Summary built on a result',
        supportingEvidence: [source.reference],
        contraryEvidence: [],
      })),
    },
  });
  const summary = generated(
    'generated_summary',
    'direct-summary',
    'symptom_summary',
    await f.summaryStorage.read('direct-summary'),
  );
  await f.save('second-answer', {
    answer: savedAnswer,
    sources: [summary],
    citations: [summary.reference],
  });
}

export async function expectReportsKept(opened: Opened) {
  for (const id of ['yields-possibility', 'built-answer', 'second-answer'])
    expect(await opened.conversation(id)).toMatchObject({
      answer: savedAnswer,
    });
  expect(await opened.records('yields-possibility')).toContain('First');
  expect(await opened.records('direct-summary')).toContain(
    'Summary built on a result',
  );
  expect(await opened.overviewPossibility()).toBe('yields-possibility');
  expect(await opened.tapFirstSource('second-answer')).toMatchObject({
    status: 'available',
  });
  expect(opened.unopened).not.toHaveBeenCalled();
  // Kept for display only.
  for (const id of [...directReports, 'second-answer'])
    expect(await opened.storage.read(id).catch(() => null)).toBeNull();
  expect(
    [
      ...(await savedReportAccessWithdrawnBatch(
        opened.database,
        directReports,
      )),
    ].sort(),
  ).toEqual([...directReports].sort());
  const { signal } = new AbortController();
  const summaries = await opened.data.summaryArtifactDiscovery!(
    new LocalEvidenceReferenceRegistry(),
  );
  const found = await summaries.search({ query: '', limit: 20, signal });
  expect(found.items.map(item => item.id)).not.toContain('direct-summary');
}
