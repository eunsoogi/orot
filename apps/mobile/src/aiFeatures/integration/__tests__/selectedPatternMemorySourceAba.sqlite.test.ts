import '../../../../test-support/mocks/localE5Backend';
import '../../../../test-support/mocks/ownedRepositories';
import { AppState } from 'react-native';
import { LOCAL_EMBEDDING_IDENTITY } from '@orot/rag';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { installConsentFingerprint } from '../../../../test-support/consentFingerprint';
import { canonicalFixture } from '../../../storage/testSupport/scopedDerivedCounterFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import * as secureDatabase from '../../../storage/secureDatabase';
import { localE5NativeBackend } from '../../../rag/localE5NativeBackend';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { type createConversationSessions } from '../../../ragConversation/conversationSessions';
import {
  seedSelectedPatternObservations,
  expectPatternInReportCatalogs,
} from '../testSupport/selectedHealthPatternTurnFixture';
import { createSelectedPatternTurnOwner } from '../testSupport/selectedPatternTurnOwnerFixture';
import { memoryRecord } from '../testSupport/featureServiceFixtures';
import {
  modelReply,
  modelToolCall,
} from '../testSupport/healthPatternToolsFixture';
import { openAiFeatureLocalData } from '../localData';
import {
  createHealthPatternToolSource,
  type HealthPatternToolSource,
} from '../healthPatternSharedTools';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

/** Same real reviewed-memory source writer and stock selected report tool.
 * Only native embedding computation and the provider response are synthetic. */
async function fixture(
  database: Awaited<ReturnType<typeof canonicalFixture>>['database'],
) {
  const secure = jest.mocked(secureDatabase);
  secure.openLocalAgentMemoryDatabase.mockResolvedValue(database);
  secure.isCurrentLocalAgentMemoryDatabase.mockImplementation(
    owner => owner === database,
  );
  const vector = Array.from(
    { length: LOCAL_EMBEDDING_IDENTITY.dimension },
    () => Math.sqrt(1 / LOCAL_EMBEDDING_IDENTITY.dimension),
  );
  jest
    .mocked(localE5NativeBackend.embedBatch)
    .mockImplementation(async texts => texts.map(() => vector));
  const memory = new SqlCipherAgentMemoryStorage(database);
  const original = memoryRecord(2);
  const record = {
    ...original,
    createdAt: Date.UTC(2035, 0, 2),
    text: 'Synthetic selected memory context.',
    meta: {
      ...original.meta,
      provenance: { reviewState: 'user_confirmed', sourceIds: [] },
    },
  };
  await memory.append(record);
  const data = await openAiFeatureLocalData();
  const source = createHealthPatternToolSource(async () => data);
  return { memory, record, source };
}

test.each(
  [false, true].flatMap(remote =>
    [false, true].map(aba => [remote, aba] as const),
  ),
)(
  'actual reviewed memory read is not made current again by restoring the same bytes (remote=%s, aba=%s)',
  async (remote, aba) => {
    const restore = installConsentFingerprint();
    const f = await canonicalFixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    let sessions: ReturnType<typeof createConversationSessions> | undefined;
    try {
      await seedSelectedPatternObservations(f.database, 14);
      const storage = createConversationArtifactStorage(f.database);
      const sessionId = 'pattern-owned';
      await storage.createSession(sessionId, await storage.currentGeneration());
      const { memory, record, source } = await fixture(f.database);
      const provider = new InMemoryFakeLanguageModelProvider({
        capabilities: { streaming: false, toolCalling: true },
      });
      // A genuine earlier tool read warms the stock local RAG schema and
      // proves the selected-period record is actually eligible. No retained
      // source from this earlier run is passed into the selected action.
      const warm = await source({
        selected: { provider, remoteProcessing: remote },
        registry: new LocalEvidenceReferenceRegistry(),
      });
      const memoryTool = warm.tools.find(
        tool => tool.id === appDataReads.memory,
      )!;
      const first = await memoryTool.search({
        operationRunId: 'warm-memory',
        operationKey: 'warm-memory-read',
        input: { query: 'Synthetic selected memory context' },
        allowedScope: {
          sourceKinds: ['reviewed_memory'],
          timeRange: {
            fromInclusive: '2035-01-01T00:00:00.000Z',
            toExclusive: '2035-01-15T00:00:00.000Z',
          },
        },
        resultLimit: 8,
        maxPayloadBytes: 64 * 1024,
        signal: new AbortController().signal,
      });
      expect('items' in first && first.items.length).toBeGreaterThan(0);
      let actualRead = 0;
      const tools: HealthPatternToolSource = async input => {
        const shared = await source(input);
        return {
          ...shared,
          tools: shared.tools.map(tool =>
            tool.id !== appDataReads.memory
              ? tool
              : {
                  ...tool,
                  async search(request, runtime) {
                    const result = await tool.search(request, runtime);
                    expect(
                      'items' in result && result.items.length,
                    ).toBeGreaterThan(0);
                    actualRead++;
                    if (aba) {
                      await memory.append({
                        ...record,
                        text: 'Changed synthetic selected memory context.',
                      });
                      expect(
                        (await memory.listRecords()).find(
                          item => item.id === record.id,
                        )?.text,
                      ).not.toBe(record.text);
                      await memory.append(record);
                      expect(
                        (await memory.listRecords()).find(
                          item => item.id === record.id,
                        )?.text,
                      ).toBe(record.text);
                    }
                    return result;
                  },
                },
          ),
        };
      };
      const generate = jest
        .spyOn(provider, 'generate')
        .mockResolvedValue(
          modelReply({
            type: 'result',
            value: { presentation: 'difference-first' },
          }),
        )
        .mockResolvedValueOnce(
          modelToolCall(
            appDataReads.memory,
            'Synthetic selected memory context',
          ),
        );
      const owner = createSelectedPatternTurnOwner({
        database: f.database,
        storage,
        sessionId,
        provider,
        weeks: 2,
        remoteProcessing: remote,
        tools,
        consent: {
          authorize: async () => 'authorized',
          isAuthorizationCurrent: () => true,
          subscribeAuthorizationInvalidation: () => () => {},
        },
      });
      sessions = owner.sessions;
      const action = await owner.activate();
      const read = jest.fn(action.readSelected);
      const settled = await action.send(read);
      expect(actualRead).toBe(1);
      if (aba) {
        expect(generate).toHaveBeenCalledTimes(1);
        expect(await storage.listCompletionIdentities()).toEqual([]);
        expect(settled).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'failed' }),
        );
      } else {
        expect(generate).toHaveBeenCalledTimes(2);
        expect(settled).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'ready' }),
        );
        const [completed] = await storage.listCompletionIdentities();
        expect(completed?.sessionId).toBe(sessionId);
        if (!completed)
          throw Error('Expected a real retained selected report.');
        const reopened = createConversationArtifactStorage(f.database);
        const [view] = await reopened.readSessionPresentationMany(
          sessionId,
          0,
          [completed.messageId],
        );
        expect(view).toMatchObject({
          status: 'complete',
          healthPattern: { version: 1 },
          savedCitations: expect.any(Array),
        });
        if (view?.status !== 'complete')
          throw Error('Expected the exact saved report to reopen.');
        await expectPatternInReportCatalogs(
          f.database,
          completed.messageId,
          view,
        );
      }
    } finally {
      sessions?.dispose();
      AppState.currentState = phase;
      f.close();
      restore();
    }
  },
);
