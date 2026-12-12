import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { readDailyReportArtifact } from '../dailyReportArtifactDiscovery';
import { createDailyReportService } from '../dailyReportService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { apple, localData } from '../featureServiceFixtures';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

test.each(['72', '７２'])(
  'saved Apple Daily artifact rejects copied numbers with the wrong domain (%s)',
  async numeric => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-daily-interpretation-'));
    const path = join(dir, 'records.sqlite');
    let db = openSqliteTestDatabase(path);
    try {
      await prepareReportDatabase(db.database);
      const wrong = `수면 시간이 ${numeric}시간으로 기록됐어요.`;
      const qualitative =
        '기록된 심박수 측정만으로 하루의 흐름을 판단하지 않아요.';
      const native = new FakeNativeBridge();
      const stream = jest.spyOn(native, 'stream');
      native.packets = [
        {
          type: 'completed',
          response: {
            text: JSON.stringify({
              indexes: [0],
              analysis: [
                { kind: 'interpretation', text: wrong, evidenceIndexes: [0] },
                {
                  kind: 'interpretation',
                  text: qualitative,
                  evidenceIndexes: [0],
                },
              ],
            }),
            toolCalls: [],
            finishReason: 'complete',
          },
        },
      ];
      const provider = new AppleFoundationModelsProvider(native);
      const selected = { providerId: provider.id, modelId: apple.modelId };
      const result = await createDailyReportService({
        database: db.database,
        now: () => '2035-01-01T12:00:00.000Z',
        createRunId: () => 'synthetic-daily-boundary',
        consent: {
          authorize: jest.fn(async () => 'renewal_required' as const),
        },
        resolveSelected: async () => ({
          status: 'ready',
          provider,
          modelId: apple.modelId,
          recipient: 'on-device',
          remoteProcessing: false,
          selection: selected,
          option: { ...apple, provider },
        }),
      })(reportRequest());
      if (result.status !== 'completed') throw new Error(result.code);
      expect(stream).toHaveBeenCalledTimes(1);
      db.close();
      db = openSqliteTestDatabase(path);
      const repo = createRecordRepository(db.database);
      const stock = localData([]).data;
      const registry = new LocalEvidenceReferenceRegistry();
      const restored = await readDailyReportArtifact({
        id: result.runId,
        database: db.database,
        registry,
        data: {
          ...stock,
          repository: { ...stock.repository, readRecord: repo.get.bind(repo) },
          manualHistory: createManualHistoryRepository(db.database),
        },
      });
      if (!restored)
        throw new Error('Saved Daily source could not be restored.');
      const [body] = restored.content.hypotheses;
      expect(restored.metadata.type).toBe('daily_report');
      expect(body?.summary).not.toContain(wrong);
      expect(body?.summary).toContain(qualitative);
      expect(body?.summary).toContain('72 회/분');
      expect(
        restored.sources.map(source => registry.resolve(source)?.sourceId),
      ).toEqual([reportObservation.id]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
