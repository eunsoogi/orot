import type { EvidenceReference } from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import {
  savedAnswer,
  savedAt,
  type withSavedReports,
} from './savedReportsOverOneRecord';

export type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];
type Opened = Parameters<Parameters<typeof withSavedReports>[1]>[0];
const text = 'Saved synthetic web explanation';
export const result = (inputSources: readonly SavedSummarySource[]) => ({
  requestKey: 'saved-request',
  createdAt: savedAt,
  originFeature: 'symptom_summary',
  originSession: 'selected',
  providerId: 'synthetic-provider',
  modelId: 'synthetic-model',
  source: {
    kind: 'public_web_search' as const,
    status: 'historical_snapshot' as const,
    retrievedAt: savedAt,
    sources: [{ title: 'Synthetic', url: 'https://example.org' }],
  },
  generatedText: text,
  inputSources,
});
export const session = { id: 'selected', version: 0 };

export const generated = (
  kind: 'generated_research' | 'generated_summary' | 'generated_conversation',
  id: string,
  type: string,
  saved: unknown,
) => {
  const revision = fingerprint(saved);
  return {
    kind,
    id,
    revision,
    reference: {
      sourceKind: 'generated_artifact' as const,
      sourceId: id,
      evidenceId: id,
      sourceRevision: revision,
      evidenceRevision: revision,
      reviewState: 'unreviewed' as const,
      locator: { kind: 'generated_artifact', type },
      effectiveTime: null,
    },
  };
};

/** One research result over `inputs`, and a report, an ordinary answer and a
 * standalone summary that were built only on that result. */
export async function saveResearch(
  f: Fixture,
  ...inputs: readonly SavedSummarySource[]
) {
  const research = createResearchArtifactStorage(f.db);
  await research.append(
    [result(inputs.length ? inputs : [f.personal])],
    await research.currentGeneration(),
    undefined,
    session,
  );
  const source = generated(
    'generated_research',
    'research-1',
    'research_web_explanation',
    await research.read(1),
  );
  const built = { sources: [source], citations: [source.reference] };
  await f.save('report', {
    ...built,
    answer: savedAnswer,
    entryIntent: 'possibilities',
  });
  await f.save('chat', built);
  await f.summaryStorage.append({
    ...f.saved,
    id: 'built-summary',
    sources: [source],
    analysis: {
      ...f.saved.analysis,
      hypotheses: f.saved.analysis.hypotheses.map(section => ({
        ...section,
        summary: 'Summary built on research',
        supportingEvidence: [source.reference],
        contraryEvidence: [],
      })),
    },
  });
  return { research, source };
}

export async function expectShown(opened: Opened) {
  for (const id of ['report', 'chat'])
    expect(await opened.tapFirstSource(id)).toMatchObject({
      status: 'available',
      document: { research: { generatedText: text } },
    });
  expect(await opened.conversation('report')).toMatchObject({
    answer: savedAnswer,
  });
  expect(await opened.conversation('chat')).not.toBeNull();
  expect(await opened.records('report')).toContain('First');
  expect(await opened.records('built-summary')).toContain(
    'Summary built on research',
  );
  // Neither the text nor its source needs a model or a source check.
  expect(opened.unopened).not.toHaveBeenCalled();
}

/** The research is gone, and so is what `kept` does not name of the results
 * that were built on it. */
export async function expectRemoved(
  opened: Opened,
  kept: readonly ('report' | 'chat' | 'built-summary')[] = [],
) {
  expect(await opened.research.readSaved(1)).toBeNull();
  for (const id of ['report', 'chat'] as const) {
    const answer = await opened.conversation(id).catch(() => null);
    if (!kept.includes(id)) expect(answer).toBeNull();
    else {
      expect(answer).not.toBeNull();
      expect(await opened.tapFirstSource(id)).toEqual({ status: 'missing' });
    }
  }
  const summary = await opened.records('built-summary');
  if (kept.includes('built-summary'))
    expect(summary).toContain('Summary built on research');
  else expect(summary).toBe('not listed');
  const { rows } = await opened.database.execute(
    "SELECT 1 FROM saved_report_source_edits WHERE report_kind = 'generated_research'",
  );
  expect(rows).toEqual([]);
}
/** Kept for display only: no model, tool or new result can use it. */
export async function expectClosed(opened: Opened) {
  const { signal } = new AbortController();
  expect(await opened.research.read(1)).toBeNull();
  const catalog = await opened.data.researchArtifactDiscovery!();
  expect(await catalog.read('research-1')).toBeNull();
  expect((await catalog.search({ query: '', limit: 10 })).items).toEqual([]);
  const registry = new LocalEvidenceReferenceRegistry();
  const summaries = await opened.data.summaryArtifactDiscovery!(registry);
  expect(await summaries.read('built-summary', signal)).toBeNull();
  const answers = await opened.data.conversationArtifactDiscovery!(registry);
  for (const id of ['report', 'chat']) {
    expect(await opened.storage.read(id).catch(() => null)).toBeNull();
    expect(await answers.read(id).catch(() => null)).toBeNull();
  }
}

/** The link to one cited source, inside the opened research result or inside
 * the research that `from` links to. */
export async function openRecordLink(
  opened: Opened,
  from?: EvidenceReference,
  id = 'report',
  ordinal = 0,
) {
  const parent = await opened.tapFirstSource(id, 0, from);
  if (parent?.status !== 'available' || !('sources' in parent.document))
    throw new Error('The saved research did not open.');
  const link = parent.document.sources[1 + ordinal];
  return { link, source: await opened.tapFirstSource(id, 0, link) };
}
