import { streamFromComplete } from '../testSupport/streamFromComplete';
import {
  AppleFoundationModelsProvider,
  type AppleFoundationModelsNativeBridge,
} from '@orot/provider-apple';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { readDailyReportArtifact } from '../dailyReportArtifactDiscovery';
import { createDailyReportService } from '../dailyReportService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { apple, localData } from '../testSupport/featureServiceFixtures';
import {
  prepareReportDatabase,
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { materialConceptWord } from '../materialWords';

test.each(['72', '７２', '일흔두'])(
  'saved Apple Daily artifact rejects wrong-domain model prose including numbers (%s)',
  async numeric => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-daily-interpretation-'));
    const path = join(dir, 'records.sqlite');
    let db = openSqliteTestDatabase(path);
    try {
      await prepareReportDatabase(db.database);
      await createRecordRepository(db.database).put('health_observation', {
        ...reportObservation,
        effectiveAt: '2035-01-01T08:15:00Z',
        recordedAt: '2035-01-01T08:15:00Z',
        ingestedAt: '2035-01-01T08:15:00Z',
      });
      const workout = {
        ...reportObservation,
        id: 'synthetic-daily-workout',
        concept: 'workout_duration',
        effectiveAt: '2035-01-01T08:00:00Z',
        endedAt: '2035-01-01T08:30:00Z',
        value: { kind: 'quantity' as const, amount: 30, unit: 'min' },
        workout: { activityType: 37, activityName: 'running' },
      };
      await createRecordRepository(db.database).put(
        'health_observation',
        workout,
      );
      const wrong = `수면 시간이 ${numeric}시간으로 기록됐어요.`;
      const qualitative = '수면 시간이 길어 심박이 늘었어요.';
      const native = new FakeNativeBridge();
      const generate = jest.fn<
        ReturnType<AppleFoundationModelsNativeBridge['generate']>,
        Parameters<AppleFoundationModelsNativeBridge['generate']>
      >(async request => {
        const facts = request.messages.flatMap(message => {
          if (message.role !== 'user' || typeof message.content !== 'string')
            return [];
          try {
            return (
              (
                JSON.parse(message.content) as {
                  facts?: { text: string }[];
                }
              ).facts ?? []
            );
          } catch {
            return [];
          }
        });
        expect(facts).not.toHaveLength(0);
        const workoutIndex = facts.findIndex(fact =>
          fact.text.includes(materialConceptWord('workout_duration')),
        );
        const heartIndex = facts.findIndex(fact =>
          fact.text.includes(materialConceptWord('heart_rate')),
        );
        expect(workoutIndex).toBeGreaterThanOrEqual(0);
        expect(heartIndex).toBeGreaterThanOrEqual(0);
        return {
          text: JSON.stringify({
            type: 'result',
            value: {
              indexes: [heartIndex, workoutIndex],
              analysis: [
                {
                  kind: 'interpretation',
                  text: wrong,
                  evidenceIndexes: [heartIndex],
                },
                {
                  kind: 'interpretation',
                  text: qualitative,
                  evidenceIndexes: [heartIndex, workoutIndex],
                },
              ],
            },
          }),
          toolCalls: [],
          finishReason: 'complete',
        };
      });
      native.generate = generate;
      streamFromComplete(native);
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
      if (result.status !== 'completed')
        throw new Error(
          result.status === 'failed' ? result.code : result.status,
        );
      expect(generate).toHaveBeenCalledTimes(1);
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
      expect(body?.summary).not.toContain(qualitative);
      expect(body?.summary).toContain(
        '심박을 측정한 시각(08:15)은 기록된 운동 구간(08:00–08:30)에 들어 있어요.',
      );
      expect(body?.summary).toContain('72 회/분');
      expect(
        restored.sources.map(source => registry.resolve(source)?.sourceId),
      ).toEqual(expect.arrayContaining([reportObservation.id, workout.id]));
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
