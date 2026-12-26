import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { Fixture } from './savedResearchOverOneRecord';

/** One word that every result of these helpers contains. */
export const sharedWord = 'zebra';

/** A saved summary with its own title and text, both named after its ID. */
export async function saveNamedSummary(
  f: Fixture,
  id: string,
  source: SavedSummarySource,
) {
  await f.summaryStorage.append({
    ...f.saved,
    id,
    sources: [source],
    analysis: {
      ...f.saved.analysis,
      hypotheses: f.saved.analysis.hypotheses.map(section => ({
        ...section,
        title: `Title of ${id}`,
        summary: `${sharedWord} text of ${id}`,
        supportingEvidence: [source.reference],
        contraryEvidence: [],
      })),
    },
  });
}

type CreateTool = (
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
) => EvidenceSearchTool;

/** Read one page after the other as a caller does, and return them all. */
export async function searchPages(
  data: AiFeatureLocalData,
  createTool: CreateTool,
  options: { readonly limit?: number; readonly bytes?: number } = {},
) {
  Object.assign(data, {
    findIdentifiers: data.findIdentifiers ?? none,
    // The fixture reports a search index that waits for a rebuild.
    loadStaleArtifacts: none,
  });
  const registry = new LocalEvidenceReferenceRegistry();
  const tool = createTool(data, registry);
  const pages = [];
  let cursor: string | undefined;
  do {
    const batch = await tool.search({
      operationRunId: 'run',
      operationKey: 'search',
      input: { query: sharedWord, ...(cursor && { cursor }) },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: options.limit ?? 8,
      maxPayloadBytes: options.bytes ?? 200_000,
      signal: new AbortController().signal,
    });
    if ('status' in batch) throw new Error('Unexpected consent result.');
    pages.push({
      batch,
      ids: batch.items.map(item => registry.resolve(item)?.sourceId),
    });
    cursor = batch.coverage[0]?.nextCursor;
  } while (cursor);
  return pages;
}

const none = async () => [];
