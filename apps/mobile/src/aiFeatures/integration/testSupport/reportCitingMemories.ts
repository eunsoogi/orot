import type { SqlDatabase } from '@orot/storage';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { captureEvidenceSources } from '../captureEvidenceSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { fingerprint } from '../evidenceUtils';

/** Saves one report whose sections each cite one stored memory, in order. The
 * citations are what a version that still looked statements up had saved. */
export async function saveReportCitingMemories(
  database: SqlDatabase,
  records: readonly PersistedMemoryRecord[],
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const cited = records.map(record => {
    const revision = fingerprint({ text: record.text, meta: record.meta });
    return registry.add({
      reference: {
        sourceKind: 'reviewed_memory',
        sourceId: record.id,
        evidenceId: record.id,
        sourceRevision: revision,
        evidenceRevision: revision,
        locator: { kind: 'agent_memory', memoryId: record.id, sourceIds: [] },
        effectiveTime: '2026-10-02T10:00:00.000Z',
        reviewState: 'unreviewed',
      },
      content: record.text,
      validate: async () => true,
      readSource: async () => ({
        status: 'available',
        document: { sourceKind: 'reviewed_memory', record },
      }),
    });
  });
  const { sources } = await captureEvidenceSources(
    cited,
    registry,
    new AbortController().signal,
  );
  const storage = createSymptomSummaryStorage(database);
  await storage.append({
    id: 'synthetic-report',
    createdAt: '2026-10-03T00:00:00Z',
    modelName: 'Synthetic',
    modelId: 'model',
    providerId: 'provider',
    inputLineage: 'complete',
    analysis: {
      presentation: 'symptom_summary',
      hypotheses: sources.map(({ reference }, index) => ({
        title: `Synthetic section ${index + 1}`,
        summary: 'Synthetic previous result',
        uncertainty: 'Unverified',
        missingData: [],
        supportingEvidence: [reference],
        contraryEvidence: [],
      })),
    },
    sources,
  });
  return { storage, sources };
}
