import { prepareUnrelatedReportWrites } from '../testSupport/unrelatedReportWrites';
import '../../../../test-support/mocks/localE5Backend';
import '../../../../test-support/mocks/ownedRepositories';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { installConsentFingerprint } from '../../../../test-support/consentFingerprint';
import { installConversationExecution } from '../../../../test-support/installConversationExecution';
import * as secureDatabase from '../../../storage/secureDatabase';
import { localE5NativeBackend } from '../../../rag/localE5NativeBackend';
import { canonicalFixture } from '../../../storage/testSupport/scopedDerivedCounterFixture';
import { seedSelectedPatternObservations } from '../testSupport/selectedHealthPatternTurnFixture';
import {
  reportObservation,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import {
  modelReply,
  modelToolCall,
} from '../testSupport/healthPatternToolsFixture';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import { createSelectedPatternQuantityReader } from '../selectedPatternQuantityReader';
import { createHealthPatternToolSource } from '../healthPatternSharedTools';
import { openAiFeatureLocalData } from '../localData';
import { requireSelectedAi } from '../provider';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import type { EvidenceBatch } from '@orot/agent-runtime';

const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-15T00:00:00Z',
  timeZone: 'UTC',
};
const plan = healthPatternPlanFor(
  'body-mass',
  'systolic-pressure',
  'same_civil_day',
  'lower_vs_upper_observed',
)!;
const pulse = {
  ...reportObservation,
  id: 'actual-supplemental-heart',
  effectiveAt: '2035-01-07T12:00:00Z',
  recordedAt: '2035-01-07T12:00:00Z',
  ingestedAt: '2035-01-07T12:00:00Z',
  value: { kind: 'quantity' as const, amount: 88, unit: 'count/min' },
};
const outside = {
  ...pulse,
  id: 'other-period-heart',
  effectiveAt: '2034-12-01T12:00:00Z',
  recordedAt: '2034-12-01T12:00:00Z',
  ingestedAt: '2034-12-01T12:00:00Z',
  value: { ...pulse.value, amount: 99 },
};

describe.each([false, true])(
  'actual stock supplemental tool, remote=%s',
  remote => {
    test.each([
      'unchanged',
      'outside edit',
      'other turn',
      'saved memory',
      'supplemental edit',
      'supplemental ABA',
    ] as const)(
      'selected comparison cannot authorize a different tool source (%s)',
      async mode => {
        const restore = installConsentFingerprint();
        const f = await canonicalFixture();
        const restoreNative = installConversationExecution();
        const secure = jest.mocked(secureDatabase);
        try {
          const repository = await seedSelectedPatternObservations(
            f.database,
            14,
          );
          await repository.put('health_observation', pulse);
          await repository.put('health_observation', outside);
          const unrelated = await prepareUnrelatedReportWrites(f.database);
          secure.openLocalAgentMemoryDatabase.mockResolvedValue(f.database);
          secure.openLocalStorage.mockResolvedValue(repository);
          secure.isCurrentLocalAgentMemoryDatabase.mockImplementation(
            owner => owner === f.database,
          );
          secure.isCurrentLocalRecordRepository.mockImplementation(
            owner => owner === repository,
          );
          const dimension = LOCAL_EMBEDDING_IDENTITY.dimension;
          const vector = Array.from({ length: dimension }, () =>
            Math.sqrt(1 / dimension),
          );
          jest
            .mocked(localE5NativeBackend.embedBatch)
            .mockImplementation(async texts => texts.map(() => vector));
          const batches: EvidenceBatch[] = [];
          const stockTools = createHealthPatternToolSource(
            openAiFeatureLocalData,
          );
          const provider = new InMemoryFakeLanguageModelProvider({
            capabilities: { streaming: false, toolCalling: true },
          });
          const generate = jest
            .spyOn(provider, 'generate')
            .mockImplementationOnce(async () =>
              modelToolCall(appDataReads.personal, 'heart_rate'),
            )
            .mockImplementationOnce(async request => {
              expect(JSON.stringify(request.messages)).toContain('88');
              expect(
                (
                  await f.database.execute(
                    'SELECT touched,unknown FROM temp.orot_scope_flags ORDER BY id',
                  )
                ).rows,
              ).toEqual([
                { touched: 0, unknown: 0 },
                { touched: 0, unknown: 0 },
              ]);
              const target = mode === 'outside edit' ? outside : pulse;
              if (mode === 'other turn') await unrelated.turn();
              else if (mode === 'saved memory') await unrelated.memory();
              else if (mode !== 'unchanged')
                await repository.put('health_observation', {
                  ...target,
                  value: { ...target.value, amount: 91 },
                });
              if (mode === 'supplemental ABA') {
                await repository.put('health_observation', pulse);
                expect(
                  await repository.get('health_observation', pulse.id),
                ).toEqual(pulse);
              }
              return modelReply({
                type: 'result',
                value: { presentation: 'difference-first' },
              });
            });
          const service = createSelectedHealthPatternService({
            selectedAi: async () =>
              requireSelectedAi(selectedReportProvider(provider, remote)),
            consent: dailyTestConsent(),
            tools: async input => {
              const actual = await stockTools(input);
              return {
                ...actual,
                tools: actual.tools.map(tool => ({
                  ...tool,
                  async search(request, runtime) {
                    const batch = await tool.search(request, runtime);
                    if ('items' in batch) batches.push(batch);
                    return batch;
                  },
                })),
              };
            },
          });
          const current = () => true;
          const question = {
            plan,
            question:
              'Synthetic selected comparison and actual supplemental lookup',
          };
          expect(
            service.prepare({
              question,
              window,
              isCurrent: current,
              readSelectedSeries: createSelectedPatternQuantityReader(
                f.database,
                {
                  isCurrent: current,
                  protectedDataAvailable: async () => true,
                },
              ),
            }),
          ).toBe(true);
          const result = await service.launch(question, {
            signal: new AbortController().signal,
            isCurrent: current,
          });
          expect(generate).toHaveBeenCalledTimes(2);
          expect(batches).toHaveLength(1);
          expect(
            batches[0]?.items.some(row => row.content.includes('88')),
          ).toBe(true);
          expect(
            batches[0]?.items.some(row => row.content.includes('99')),
          ).toBe(false);
          expect(result.status).toBe(
            mode === 'unchanged' ||
              mode === 'outside edit' ||
              mode === 'other turn' ||
              mode === 'saved memory'
              ? 'ready'
              : 'failed',
          );
          expect(
            (
              await f.database.execute(
                "SELECT name FROM sqlite_temp_master WHERE name GLOB 'orot_scope_*'",
              )
            ).rows,
          ).toEqual([]);
        } finally {
          secure.isCurrentLocalAgentMemoryDatabase.mockReturnValue(false);
          secure.isCurrentLocalRecordRepository.mockReturnValue(false);
          restoreNative();
          restore();
          f.close();
        }
      },
    );
  },
);
