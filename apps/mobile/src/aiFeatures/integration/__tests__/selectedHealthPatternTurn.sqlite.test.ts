import { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
import {
  modelWireWithoutSelectedPeriod,
  syntheticHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';
import {
  listRecentMaterial,
  listGeneratedReports,
} from '../../../generatedReports/catalog';
import { createGeneratedReportReader } from '../../../generatedReports/readers';
import { AppState } from 'react-native';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import {
  prepareReportDatabase,
  reportObservation,
} from '../testSupport/dailyReportFailureStageFixtures';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import { sendSelectedHealthPatternChoice } from '../selectedHealthPatternTurn';

test.each([2, 4, 8])(
  'selected %i-week actual report uses one model receipt, retains and reopens all verified original references',
  async weeks => {
    const f = openFinalSaveSqlite(true);
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    let sessions: ReturnType<typeof createConversationSessions> | undefined;
    try {
      await prepareReportDatabase(f.database);
      const repository = createRecordRepository(f.database);
      const measured = weeks === 2 ? 14 : 28;
      for (let idx = 1; idx <= measured; idx++) {
        const at = '2035-01-' + String(idx).padStart(2, '0') + 'T12:00:00Z';
        for (const [kind, concept, unit, amount] of [
          ['weight', 'body_mass', 'kg', 65 + idx],
          ['systolic', 'blood pressure systolic', 'mmHg', 100 + idx * 8],
          ['diastolic', 'blood pressure diastolic', 'mmHg', 60 + idx],
        ] as const)
          await repository.put('health_observation', {
            ...reportObservation,
            id: kind + '-' + idx,
            concept,
            value: { kind: 'quantity', unit, amount },
            effectiveAt: at,
            recordedAt: at,
            ingestedAt: at,
          });
      }
      // Keep normal first-boot schema writes before opening the selected evidence epoch.
      const storage = createConversationArtifactStorage(f.database);
      const sessionId = 'pattern-owned';
      await storage.createSession(sessionId, await storage.currentGeneration());
      await initializeMemoryOnlyTempStore(f.database);
      const provider = new InMemoryFakeLanguageModelProvider({
        capabilities: { streaming: false },
      });
      const generate = jest.spyOn(provider, 'generate').mockResolvedValue(
        providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: { presentation: 'difference-first' },
            citations: ['e1'],
          }),
          finishReason: 'complete',
          toolCalls: [],
        }),
      );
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
          remoteProcessing: false,
          selection: model,
          option: {
            provider,
            modelId: model.modelId,
            displayName: 'Synthetic',
            privacyBoundary: 'on-device',
            availability: { status: 'available' },
            ...onDeviceContextWindow,
          },
        }),
        consent: { authorize: async () => 'authorized' },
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
      const read = jest.fn(
        createSelectedPatternQuantityReader(f.database, {
          isCurrent,
          protectedDataAvailable: async () => true,
        }),
      );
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
      const reader = createGeneratedReportReader(f.database);
      for (const list of [listRecentMaterial, listGeneratedReports]) {
        const rows = await list(f.database);
        const [row] = rows.filter(item => item.id === stored!.messageId);
        expect(row).toMatchObject({
          kind: 'health_pattern',
          origin: 'conversation',
        });
        if (!row || row.origin === 'memory') throw Error('No saved comparison');
        const detail = await reader.read(row, new AbortController().signal);
        expect(detail?.healthPattern).toEqual(view.healthPattern);
        expect(detail?.conversationSources?.citations).toEqual(
          view.savedCitations,
        );
      }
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
