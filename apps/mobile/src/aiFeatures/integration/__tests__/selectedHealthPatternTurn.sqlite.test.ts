import { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
import {
  modelWireWithoutSelectedPeriod,
  syntheticHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';
import {
  expectPatternInReportCatalogs,
  seedSelectedPatternObservations,
} from '../testSupport/selectedHealthPatternTurnFixture';
import { AppState } from 'react-native';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
} from '@orot/model-runtime';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import { sendSelectedHealthPatternChoice } from '../selectedHealthPatternTurn';

test.each([
  { weeks: 2, revoke: false },
  { weeks: 4, revoke: false },
  { weeks: 8, revoke: false },
  { weeks: 2, revoke: true },
])(
  'selected $weeks-week report saves the answer with its original links, also when consent ends as it arrives (revoke=$revoke)',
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
      const invalidators = new Set<() => void>();
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementation(async () => {
          if (revoke) {
            selectedGrant = false;
            for (const invalidated of invalidators) invalidated();
          }
          return providerSuccess({
            text: JSON.stringify({
              type: 'result',
              value: { presentation: 'difference-first' },
              ...(revoke ? { citations: ['e1'] } : {}),
            }),
            finishReason: 'complete',
            toolCalls: [],
          });
        });
      const model = { providerId: provider.id, modelId: 'synthetic' };
      const createdAt = new Date(
        Date.UTC(2035, 0, 1 + 7 * weeks),
      ).toISOString();
      sessions = createConversationSessions({
        continuousSession: async () => ({
          id: sessionId,
          version: 0,
          updatedAt: createdAt,
          model,
        }),
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          createId: () => 'pattern-turn',
          now: () => createdAt,
        }),
        restoreSession: async () => [],
      });
      sessions.setRootConversationVisible(true);
      await sessions.synchronizeModel();
      const id = sessions.getSnapshot().activeId;
      expect(sessions.savedReportLease(id)).toEqual({
        id: sessionId,
        version: 0,
      });
      sessions.setDraft(id, 'Preserve this unsent draft.');
      const service = createSelectedHealthPatternService({
        selectedAi: async () => ({
          status: 'ready',
          ...model,
          provider,
          recipient: 'device',
          remoteProcessing: revoke,
          selection: model,
          option: {
            provider,
            modelId: model.modelId,
            displayName: 'Synthetic',
            privacyBoundary: revoke ? 'selected-context-remote' : 'on-device',
            availability: { status: 'available' },
            ...(revoke ? {} : onDeviceContextWindow),
          },
        }),
        consent: {
          authorize: async () => 'authorized',
          isAuthorizationCurrent: () => selectedGrant,
          subscribeAuthorizationInvalidation(_request, listener) {
            invalidators.add(listener);
            return () => invalidators.delete(listener);
          },
        },
        tools: syntheticHealthPatternTools(),
      });
      const plan = healthPatternPlanFor(
        'body-mass',
        'systolic-pressure',
        'same_civil_day',
        'lower_vs_upper_observed',
      )!;
      expect(supportsSelectedHealthPatternPlan(plan)).toBe(true);
      expect(supportsSelectedHealthPatternPlan({ ...plan })).toBe(false);
      const question = {
        plan,
        question: 'Synthetic selected measurement comparison',
      };
      const isCurrent = () => true;
      const readSelected = createSelectedPatternQuantityReader(f.database, {
        isCurrent,
        protectedDataAvailable: async () => true,
      });
      const read = jest.fn(readSelected);
      expect(
        service.prepare({
          question,
          isCurrent,
          window: {
            fromInclusive: '2035-01-01T00:00:00Z',
            toExclusive: createdAt,
            timeZone: 'UTC',
          },
          readSelectedSeries: read,
        }),
      ).toBe(true);
      expect(read).not.toHaveBeenCalled();
      const settled = jest.fn();
      const route = new AbortController();
      const operation = sendSelectedHealthPatternChoice(
        sessions,
        id,
        {
          service,
          question,
          isCurrent,
          present: () => 'Synthetic verified pattern result.',
          settled,
        },
        route.signal,
      );
      expect(operation).toBeDefined();
      await operation;
      expect(read).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledTimes(1);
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
      expect(settled).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'ready' }),
      );
      const [stored] = await storage.listCompletionIdentities();
      expect(stored).toBeDefined();
      expect(settled.mock.calls[0]?.[0]?.references).toHaveLength(2 * measured);
      const [view] = await storage.readSessionPresentationMany(sessionId, 0, [
        stored!.messageId,
      ]);
      expect(view).toMatchObject({
        status: 'complete',
        healthPattern: {
          version: 1,
          planId: plan.id,
          outcomeDifference: 4 * measured,
        },
        savedCitations: expect.any(Array),
      });
      if (view?.status !== 'complete')
        throw Error('The actual saved view failed to reopen.');
      expect(view.savedCitations).toHaveLength(2 * measured);
      await expectPatternInReportCatalogs(f.database, stored!.messageId, view);
      expect(read).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(
        sessions.getSnapshot().sessions.find(row => row.id === id)?.draft,
      ).toBe('Preserve this unsent draft.');
    } finally {
      sessions?.dispose();
      AppState.currentState = phase;
      f.close();
    }
  },
);
