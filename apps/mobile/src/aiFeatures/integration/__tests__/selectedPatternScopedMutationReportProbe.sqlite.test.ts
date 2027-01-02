import { prepareUnrelatedReportWrites } from '../testSupport/unrelatedReportWrites';
import { seedSelectedPatternObservations } from '../testSupport/selectedHealthPatternTurnFixture';
import { AppState } from 'react-native';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
} from '@orot/model-runtime';
import { canonicalFixture } from '../../../storage/testSupport/scopedDerivedCounterFixture';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createSelectedPatternTurnOwner } from '../testSupport/selectedPatternTurnOwnerFixture';

import {
  scopedPatternMutationCases,
  mutateSelectedPatternScope,
} from '../testSupport/scopedPatternMutationFixture';

test.each(
  [false, true].flatMap(remote =>
    scopedPatternMutationCases.map(mode => [remote, mode] as const),
  ),
)(
  'selected report only stops before dispatch for changes in the selected comparison (remote=%s, %s)',
  async (remote, mode) => {
    const weeks = 2;
    const f = await canonicalFixture();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    let sessions: ReturnType<typeof createConversationSessions> | undefined;
    try {
      const measured = 14;
      const repository = await seedSelectedPatternObservations(
        f.database,
        measured,
      );
      const outside = (await repository.get('health_observation', 'weight-1'))!;
      const out = {
        ...outside,
        id: 'outside',
        effectiveAt: '2034-12-01T12:00:00Z',
        recordedAt: '2034-12-01T12:00:00Z',
        ingestedAt: '2034-12-01T12:00:00Z',
      };
      await repository.put('health_observation', out);
      // Keep normal first-boot schema writes before opening the selected evidence epoch.
      const storage = createConversationArtifactStorage(f.database);
      const sessionId = 'pattern-owned';
      await storage.createSession(sessionId, await storage.currentGeneration());
      const unrelated = await prepareUnrelatedReportWrites(f.database);
      const provider = new InMemoryFakeLanguageModelProvider({
        capabilities: { streaming: false },
      });
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementation(async () => {
          return providerSuccess({
            text: JSON.stringify({
              type: 'result',
              value: { presentation: 'difference-first' },
            }),
            finishReason: 'complete',
            toolCalls: [],
          });
        });
      const owner = createSelectedPatternTurnOwner({
        database: f.database,
        storage,
        sessionId,
        provider,
        weeks,
        remoteProcessing: remote,
        consent: {
          authorize: async () => 'authorized',
          isAuthorizationCurrent: () => true,
          subscribeAuthorizationInvalidation: () => () => {},
        },
      });
      sessions = owner.sessions;
      const action = await owner.activate();
      const { readSelected } = action;
      const read = jest.fn<
        ReturnType<typeof readSelected>,
        Parameters<typeof readSelected>
      >(async (...args) => {
        const actual = await readSelected(...args);
        expect(actual.status).toBe('ready');
        if (actual.status !== 'ready')
          throw Error('Expected comparison before mutation.');
        await mutateSelectedPatternScope(
          f.database,
          repository,
          outside,
          out,
          mode,
          unrelated,
        );

        return actual;
      });
      const settled = await action.send(read);
      if (mode.startsWith('inside') || mode === 'unknown-schema') {
        expect(generate).not.toHaveBeenCalled();
        expect(await storage.listCompletionIdentities()).toEqual([]);
        expect(settled).toHaveBeenCalledWith({
          status: 'failed',
          kind:
            mode === 'unknown-schema' ? 'retrieval_failed' : 'stale_evidence',
        });
        return;
      }
      expect(generate).toHaveBeenCalledTimes(1);
      await action.expectSaved(measured, settled, read, generate);
    } finally {
      sessions?.dispose();
      AppState.currentState = phase;
      f.close();
    }
  },
);
