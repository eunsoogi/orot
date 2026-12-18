import type { SqlDatabase } from '@orot/storage';
import { withOverviewDailyReportView } from '../../../conversationTools/overviewDailyReportView';
import { generatedMaterialSelection } from '../../../ragConversation/generatedMaterialSelection';
import * as pickerProtection from '../../../ragConversation/conversationRecordingPickerPage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import type { DailyReportLookup } from '../../../storage/dailyReportStorageTypes';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import type { AiFeatureLocalData } from '../localData';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import * as today from '../dailyReportTodayIdentity';

export function dailyPrivateReaderData(
  database: SqlDatabase,
): AiFeatureLocalData {
  return {
    ...createLocalEvidenceData(database),
    repository: createLocalHealthEvidenceRepository(database),
    loadMemoryRecords: async () => [],
    memoryStorage: { listRecords: async () => [] },
    rag: {
      index: async () => {
        throw new Error('Daily reader must not index.');
      },
      search: async () => {
        throw new Error('Daily reader must not search the embedding cache.');
      },
    },
  };
}

export async function expectDailyReportPrivateModelReaders(
  database: SqlDatabase,
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
  artifactId: string,
  lease: { id: string; version: number },
) {
  const data = dailyPrivateReaderData(database);
  const registry = new LocalEvidenceReferenceRegistry();
  const discover = createSummaryArtifactDiscovery({
    database,
    data,
    registry,
    storage: createSymptomSummaryStorage(database),
  });
  const { signal } = new AbortController();
  const day = jest
    .spyOn(today, 'todayIdentity')
    .mockReturnValue(saved.context.identity);
  const protection = jest
    .spyOn(pickerProtection, 'currentRecordingProtection')
    .mockResolvedValue(true);
  try {
    const tool = withOverviewDailyReportView({
      base: {
        id: 'local-generated-artifacts',
        sourceKind: 'generated_artifact',
        execution: 'local_read_only',
        description: 'Synthetic generated artifact tool',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
        },
        parseInput(raw) {
          return typeof raw === 'object' &&
            raw &&
            'query' in raw &&
            typeof raw.query === 'string'
            ? { query: raw.query }
            : undefined;
        },
        async search() {
          throw new Error('Expected exact Overview view');
        },
      },
      data: { ...data, summaryArtifactDiscovery: async () => discover },
      registry,
      feature: createDailyReportStorage(database),
      owner: { operationRunId: 'owned-test', signal },
      modelCurrent: () => true,
      captureProtection: () => ({
        isActive: () => true,
        protectedDataAvailable: async () => true,
      }),
    });
    const result = await tool.search({
      input: { query: 'current saved report', view: 'overview_daily_report' },
      operationRunId: 'owned-test',
      operationKey: 'overview-daily',
      maxPayloadBytes: 4096,
      resultLimit: 1,
      executionLimits: 'unbounded',
      signal,
      allowedScope: { sourceKinds: ['generated_artifact'] },
    });
    if ('status' in result) throw new Error('Expected current source');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.content).toContain('기록된 심박수 측정값');
    expect(result.items[0]?.content).not.toContain('300 kcal');

    const guarded = guardedNativeDatabase(database);
    const storage = createConversationArtifactStorage(guarded);
    expect(
      await storage.bookmarkDailyReport({
        artifactId,
        lease,
        current: () => true,
      }),
    ).toBe(true);
    const catalog = await generatedMaterialSelection(guarded, () => true);
    const row = catalog?.rows.find(entry => entry.kind === 'daily');
    if (!row) throw new Error('Expected authorized Daily bookmark.');
    const picked = await catalog?.pick(row);
    const material = await picked?.read();
    expect(material?.content).toContain('기록된 심박수 측정값');
    expect(material?.content).not.toContain('300 kcal');
  } finally {
    protection.mockRestore();
    day.mockRestore();
  }
}
