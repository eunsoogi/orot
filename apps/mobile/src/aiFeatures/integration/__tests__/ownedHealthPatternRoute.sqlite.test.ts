import { syntheticHealthPatternTools } from '../testSupport/healthPatternToolsFixture';
import { installNativeModule } from '../../../../test-support/installNativeModule';
import { AppState } from 'react-native';
import { t } from '../../../i18n';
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
import { seedSelectedPatternObservations } from '../testSupport/selectedHealthPatternTurnFixture';
import { createOwnedHealthPatternRoute } from '../ownedHealthPatternRoute';
import { bindCanonicalEvidenceOwner } from '../../../storage/canonicalEvidenceOwner';
for (const failure of [
  'none',
  'unoffered-data-empty',
  'source-removed',
  'native-generation',
  'database-replaced',
  'selection-witness-missing',
  'selection-witness-expired',
] as const) {
  test(
    'actual owned Pattern route handles stock archive with race ' + failure,
    async () => {
      const f = openFinalSaveSqlite(true);
      const phase = AppState.currentState;
      AppState.currentState = 'active';
      let generation = 'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc';
      const restoreExecution = installNativeModule(
        'ConversationExecutionModule',
        {
          protectedDataAvailable: async () => true,
          encounterProtectedDataGeneration: async () => generation,
          addListener() {},
          removeListeners() {},
        },
      );
      let sessions: ReturnType<typeof createConversationSessions> | undefined;
      try {
        const repository = await seedSelectedPatternObservations(f.database, 8);
        const storage = createConversationArtifactStorage(f.database);
        const sessionId = 'pattern-owned';
        await storage.createSession(
          sessionId,
          await storage.currentGeneration(),
        );
        await initializeMemoryOnlyTempStore(f.database);
        const provider = new InMemoryFakeLanguageModelProvider({
          capabilities: { streaming: false },
        });
        const generate = jest
          .spyOn(provider, 'generate')
          .mockImplementation(async () => {
            if (failure === 'source-removed')
              await repository.delete('health_observation', 'weight-1');
            else if (failure === 'native-generation')
              generation = 'b1b2c3d4-a1b2-a1b2-a1b2-123456789abc';
            else if (failure === 'database-replaced')
              bindCanonicalEvidenceOwner(() => undefined);
            return providerSuccess({
              text: JSON.stringify({
                type: 'result',
                value: { presentation: 'difference-first' },
                citations: ['e1'],
              }),
              finishReason: 'complete',
              toolCalls: [],
            });
          });
        const model = { providerId: provider.id, modelId: 'synthetic' };
        const createdAt = '2035-01-29T00:00:00.000Z';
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
        const lease = { id: sessionId, version: 0 };
        expect(sessions.savedReportLease(id)).toEqual(lease);
        sessions.setDraft(id, 'Preserve this unsent draft.');
        const operation = createOwnedHealthPatternRoute({
          selectedAi: async () => ({
            status: 'ready',
            ...model,
            provider,
            recipient: 'device',
            remoteProcessing: false,
            ...(failure !== 'selection-witness-missing' && {
              onDeviceSelectionWitness: {
                isCurrent: () => failure !== 'selection-witness-expired',
                subscribe: () => () => {},
              },
            }),
            selection: model,
            option: {
              provider,
              modelId: model.modelId,
              displayName: 'Synthetic',
              privacyBoundary: 'on-device',
              availability: { status: 'available' },
            },
          }),
          consent: { authorize: async () => 'authorized' },
          tools: syntheticHealthPatternTools(),
        });
        const missingSteps = failure === 'unoffered-data-empty';
        const plan = healthPatternPlanFor(
          missingSteps ? 'steps' : 'body-mass',
          missingSteps ? 'steps' : 'systolic-pressure',
          'same_civil_day',
          missingSteps
            ? 'weekday_vs_weekend_observed'
            : 'lower_vs_upper_observed',
        )!;
        const choice = {
          plan,
          question: 'Synthetic selected measurement comparison',
        };
        const window = {
          fromInclusive: '2035-01-01T00:00:00Z',
          toExclusive: createdAt,
          timeZone: 'UTC',
        };
        bindCanonicalEvidenceOwner(() => f.database);
        const controller = new AbortController();
        const retire = jest.fn(() => controller.abort());
        let evidenceReads = 0;
        f.hooks.afterStatement = sql => {
          if (/from\s+health_observations/iu.test(sql)) evidenceReads++;
        };
        const owned = await operation.acquire({
          store: sessions,
          signal: controller.signal,
          isCurrent: () => !controller.signal.aborted,
          retire,
        });
        if (!owned) throw Error('Missing protected Pattern owner');
        expect(evidenceReads).toBe(0);
        expect(generate).not.toHaveBeenCalled();
        const result = await owned.launch(choice, window, {
          weeks: 4,
          signal: controller.signal,
          isCurrent: () => !controller.signal.aborted,
        });
        if (failure === 'unoffered-data-empty') {
          expect(result).toEqual({ status: 'non-comparable' });
          expect(generate).not.toHaveBeenCalled();
          expect(await storage.listCompletionIdentities()).toEqual([]);
          return;
        }
        if (
          failure === 'selection-witness-missing' ||
          failure === 'selection-witness-expired'
        ) {
          expect(result).toEqual({ status: 'model-unavailable' });
          expect(evidenceReads).toBe(0);
          expect(generate).not.toHaveBeenCalled();
          expect(await storage.listCompletionIdentities()).toEqual([]);
          return;
        }
        if (failure !== 'none') {
          expect(result).toEqual(
            failure === 'source-removed'
              ? { status: 'failed', kind: 'stale_evidence' }
              : { status: 'cancelled' },
          );
          if (failure === 'source-removed')
            expect(
              JSON.stringify(
                sessions.getSnapshot().sessions.find(row => row.id === id),
              ),
            ).toContain(t('ragConversation.failureStaleEvidence'));
          expect(generate).toHaveBeenCalledTimes(1);
          expect(await storage.listCompletionIdentities()).toEqual([]);
          return;
        }
        expect(result).toMatchObject({ status: 'ready' });
        expect(retire).not.toHaveBeenCalled();
        expect(generate).toHaveBeenCalledTimes(1);
        if (result.status !== 'ready') throw Error('missing protected result');
        const source = await owned.readSource(
          result,
          result.references[0]!,
          () => true,
          controller.signal,
        );
        expect(source.status).toBe('available');
        expect(evidenceReads).toBeGreaterThan(0);
        // A lock that the app has not heard of yet, during the read of a press.
        for (const [index, refusing] of [false, true].entries()) {
          let locked = false;
          const lock = () => {
            if (!locked) generation = generation.replace(/^./u, String(index));
            locked = true;
            if (refusing) throw new Error('Synthetic protected file.');
          };
          f.hooks.direct = lock;
          f.hooks.beforeStatement = lock;
          const press = () =>
            owned.readSource(
              result,
              result.references[0]!,
              () => true,
              controller.signal,
            );
          expect(await press()).toEqual({ status: 'unavailable' });
          expect(locked).toBe(true);
          f.hooks.direct = undefined;
          f.hooks.beforeStatement = undefined;
          expect((await press()).status).toBe('available');
        }
        const completions = await storage.listCompletionIdentities();
        expect(completions).toHaveLength(1);
        const [stored] = completions;
        expect(stored).toBeDefined();
        const [view] = await storage.readSessionPresentationMany(sessionId, 0, [
          stored!.messageId,
        ]);
        expect(view).toMatchObject({
          status: 'complete',
          healthPattern: { version: 1, planId: plan.id, outcomeDifference: 32 },
          savedCitations: expect.any(Array),
        });
        expect(
          sessions.getSnapshot().sessions.find(row => row.id === id)?.draft,
        ).toBe('Preserve this unsent draft.');
        await repository.delete('health_observation', 'weight-1');
        const changedSource = await owned.readSource(
          result,
          result.references[0]!,
          () => true,
          controller.signal,
        );
        expect(changedSource.status).not.toBe('available');
      } finally {
        sessions?.dispose();
        bindCanonicalEvidenceOwner(() => undefined);
        restoreExecution();
        AppState.currentState = phase;
        f.close();
      }
    },
  );
}
