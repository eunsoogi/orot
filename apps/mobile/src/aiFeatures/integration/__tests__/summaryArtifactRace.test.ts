import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createSummaryArtifactTool } from '../../../conversationTools/summaryArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { fingerprint } from '../evidenceUtils';
import { localData } from '../testSupport/featureServiceFixtures';

test('returns the saved summary it read when its source is deleted during the identifier scan', async () => {
  await withMigratedDatabase(async connection => {
    const history = createManualHistoryRepository(connection.database);
    const entry = await history.create({
      kind: 'note',
      title: 'Synthetic',
      details: 'Synthetic history',
      effectiveDate: { status: 'unknown' },
    });
    const evidence = await history.getEvidence(entry.id);
    const storage = createSymptomSummaryStorage(connection.database);
    await storage.append({
      id: 'saved',
      createdAt: '2035-01-01T00:00:00Z',
      modelName: 'Synthetic',
      modelId: 'model',
      providerId: 'provider',
      inputLineage: 'complete',
      analysis: {
        presentation: 'symptom_summary',
        hypotheses: [
          {
            title: 'Earlier summary',
            summary: 'Synthetic saved interpretation',
            uncertainty: 'Not confirmed',
            missingData: [],
            supportingEvidence: [reference],
            contraryEvidence: [],
          },
        ],
      },
      sources: [
        {
          reference,
          records: [
            {
              kind: 'manual_history',
              id: entry.id,
              revision: fingerprint(evidence),
            },
          ],
        },
      ],
    });
    const registry = new LocalEvidenceReferenceRegistry();
    const removeSource = () =>
      connection.database.execute(
        'DELETE FROM manual_history_entries WHERE id = ?',
        [entry.id],
      );
    const data = Object.assign(localData([]).data, {
      manualHistory: history,
      findIdentifiers: async () => {
        await removeSource();
        return [];
      },
      summaryArtifactDiscovery: async (
        currentRegistry: LocalEvidenceReferenceRegistry,
      ) =>
        createSummaryArtifactDiscovery({
          database: connection.database,
          storage,
          data,
          registry: currentRegistry,
        }),
    });
    const tool = createSummaryArtifactTool(data, registry);
    const batch = await tool.search({
      operationRunId: 'run',
      operationKey: 'search',
      input: { query: 'Synthetic' },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: 1,
      maxPayloadBytes: 20000,
      signal: new AbortController().signal,
    });
    expect('items' in batch && batch.items).toHaveLength(1);
  });
});
