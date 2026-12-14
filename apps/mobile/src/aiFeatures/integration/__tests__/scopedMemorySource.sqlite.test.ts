import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { localData, memoryRecord, apple } from '../featureServiceFixtures';
import { toolsFor } from '../featureServiceExecution';
import { conversationGeneratedTools } from '../conversationGeneratedTools';
import { captureEvidenceSources } from '../captureEvidenceSources';
import { bindScopedAppReads } from '../scopedAppReads';
import { evidenceConsentScope } from '../evidenceConsentScope';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../../agent/evidenceWorkflowBudget';

test('a reviewed memory is reachable through the saved parent only with the same run and current revision', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const { database } = connection;
    await runMigrations(database);
    const storage = createSymptomSummaryStorage(database);
    const memory = memoryRecord(1);
    const local = localData([memory]);
    const memories = new SqlCipherAgentMemoryStorage(database);
    await memories.append(memory);
    const data = { ...local.data, loadMemoryRecords: () => memories.load() };
    const registry = new LocalEvidenceReferenceRegistry();
    const discovery = {
      ...data,
      summaryArtifactDiscovery: async (
        current: LocalEvidenceReferenceRegistry,
      ) =>
        createSummaryArtifactDiscovery({
          database,
          storage,
          data,
          registry: current,
        }),
    };
    const signal = new AbortController().signal;
    const execution = {
      operationRunId: 'owner',
      providerId: apple.provider.id,
      modelId: apple.modelId,
      remoteProcessing: false,
      recipient: 'on-device',
      budget: EVIDENCE_WORKFLOW_BUDGET,
      allowedScope: {
        sourceKinds: [
          'personal_record',
          'generated_artifact',
          'reviewed_memory',
        ] as const,
      },
      consentScope: evidenceConsentScope({
        purpose: 'symptom_summary',
        generatedArtifacts: true,
        publicWeb: false,
        external: false,
      }),
    };
    const tools = bindScopedAppReads({
      execution,
      provider: apple.provider,
      tools: [
        ...toolsFor(undefined, discovery, registry),
        ...conversationGeneratedTools(discovery, registry, undefined).tools,
      ],
      revalidateEvidence: (refs, active) =>
        registry.revalidateEvidence(refs, active),
    });
    const lookup = async (
      name: string,
      input: Record<string, string>,
      operationRunId = 'owner',
    ) => {
      const tool = tools.find(value => value.id === name);
      if (!tool) throw new Error('Missing tool');
      const batch = await tool.search({
        operationRunId,
        operationKey: name,
        input,
        allowedScope: execution.allowedScope,
        signal,
        resultLimit: 4,
        maxPayloadBytes: 20000,
      });
      if ('status' in batch || !batch.items[0])
        throw new Error('No matching evidence');
      return batch.items[0];
    };
    const reviewed = await lookup(appDataReads.memory, { query: '기억 내용' });
    expect(reviewed.content).toContain('기억 내용');
    const captured = await captureEvidenceSources([reviewed], registry, signal);
    const citation = captured.sources[0]!.reference;
    await storage.append({
      id: 'synthetic-summary',
      createdAt: '2035-01-01T00:00:00Z',
      modelName: 'Synthetic',
      modelId: 'model',
      providerId: 'provider',
      inputLineage: 'complete',
      analysis: {
        presentation: 'symptom_summary',
        hypotheses: [
          {
            title: 'Synthetic review',
            summary: 'Synthetic previous result',
            uncertainty: 'Unverified',
            missingData: [],
            supportingEvidence: [citation],
            contraryEvidence: [],
          },
        ],
      },
      sources: captured.sources,
    });
    await expect(
      lookup(appDataReads.memorySource, { evidenceId: reviewed.evidenceId }),
    ).rejects.toThrow();
    const parent = await lookup(appDataReads.generated, { query: 'Synthetic' });
    const { evidenceId } = JSON.parse(parent.content).sections[0]
      .supportingSources[0];
    await expect(
      lookup(appDataReads.memorySource, { evidenceId }, 'other'),
    ).rejects.toThrow();
    const detail = await lookup(appDataReads.memorySource, { evidenceId });
    expect(detail.content).toContain('기억 내용');
    expect(detail.content).not.toContain(memory.id);
    expect(registry.resolve(detail)).toEqual(citation);
    await memories.tombstone(memory.id);
    await expect(
      lookup(appDataReads.memorySource, { evidenceId }),
    ).rejects.toThrow();
    expect(await registry.revalidateEvidence([detail], signal)).toBe(false);
  } finally {
    connection.close();
  }
});
