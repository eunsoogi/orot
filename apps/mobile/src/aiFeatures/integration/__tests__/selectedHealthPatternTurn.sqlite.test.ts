import { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
import { modelWireWithoutSelectedPeriod } from '../testSupport/healthPatternToolsFixture';
import { seedSelectedPatternObservations } from '../testSupport/selectedHealthPatternTurnFixture';
import { createSelectedPatternTurnOwner } from '../testSupport/selectedPatternTurnOwnerFixture';
import { AppState } from 'react-native';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
} from '@orot/model-runtime';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import type { createConversationSessions } from '../../../ragConversation/conversationSessions';

test.each([
  { weeks: 2, revoke: false },
  { weeks: 4, revoke: false },
  { weeks: 8, revoke: false },
  { weeks: 2, revoke: true },
])(
  'selected $weeks-week report publishes original links only if the terminal authority remains live (revoke=$revoke)',
  async ({ weeks, revoke }) => {
    const f = openFinalSaveSqlite(true);
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    let sessions: ReturnType<typeof createConversationSessions> | undefined;
    try {
      const measured = weeks === 2 ? 14 : 28;
      await seedSelectedPatternObservations(f.database, measured);
      // Keep normal first-boot schema writes before opening the selected evidence epoch.
      const storage = createConversationArtifactStorage(f.database);
      const sessionId = 'pattern-owned';
      await storage.createSession(sessionId, await storage.currentGeneration());
      await initializeMemoryOnlyTempStore(f.database);
      const provider = new InMemoryFakeLanguageModelProvider({
        capabilities: { streaming: false },
      });
      let selectedGrant = true;
      let writerReturned = false;
      let revoked = false;
      const invalidators = new Set<() => void>();
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementation(async () => {
          writerReturned = true;
          return providerSuccess({
            text: JSON.stringify({
              type: 'result',
              value: { presentation: 'difference-first' },
              // The race control must also pass the previous strict wire schema.
              ...(revoke ? { citations: ['e1'] } : {}),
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
        remoteProcessing: revoke,
        ...(revoke ? {} : { contextWindow: onDeviceContextWindow }),
        consent: {
          authorize: async () => 'authorized',
          isAuthorizationCurrent: () => selectedGrant,
          subscribeAuthorizationInvalidation(_request, listener) {
            invalidators.add(listener);
            return () => invalidators.delete(listener);
          },
        },
      });
      sessions = owner.sessions;
      const createdAt = owner.createdAt;
      const selected = await owner.activate();
      const { readSelected } = selected;
      const read = jest.fn<
        ReturnType<typeof readSelected>,
        Parameters<typeof readSelected>
      >(async (...args) => {
        const actual = await readSelected(...args);
        return actual.status === 'ready'
          ? {
              ...actual,
              async reproveScope(signal) {
                if (revoke && writerReturned && selectedGrant) {
                  selectedGrant = false;
                  revoked = true;
                  for (const invalidated of invalidators) invalidated();
                }
                return actual.reproveScope(signal);
              },
            }
          : actual;
      });
      const settled = await selected.send(read);
      expect(generate).toHaveBeenCalledTimes(1);
      if (revoke) {
        expect(revoked).toBe(true);
        expect(await storage.listCompletionIdentities()).toEqual([]);
        expect(settled).toHaveBeenCalledWith({ status: 'denied' });
        return;
      }
      const modelWire = modelWireWithoutSelectedPeriod(
        generate.mock.calls[0]?.[0],
        {
          fromInclusive: '2035-01-01T00:00:00Z',
          toExclusive: createdAt,
          timeZone: 'UTC',
        },
      );
      expect(modelWire).not.toContain('2035-01');
      expect(modelWire).not.toContain('weight-1');
      expect(modelWire).not.toContain('Return every supplied evidenceId');
      expect(modelWire).not.toMatch(/"evidenceId":"e2"/);
      await selected.expectSaved(measured, settled, read, generate);
    } finally {
      sessions?.dispose();
      AppState.currentState = phase;
      f.close();
    }
  },
);
