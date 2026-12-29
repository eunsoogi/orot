import type { SqlDatabase } from '@orot/storage';
import type { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
import type { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import {
  createSelectedPatternQuantityReader,
  supportsSelectedHealthPatternPlan,
} from '../selectedPatternQuantityReader';
import { sendSelectedHealthPatternChoice } from '../selectedHealthPatternTurn';
import { syntheticHealthPatternTools } from './healthPatternToolsFixture';
import { expectPatternInReportCatalogs } from './selectedHealthPatternTurnFixture';

type Storage = ReturnType<typeof createConversationArtifactStorage>;
type Consent = Parameters<
  typeof createSelectedHealthPatternService
>[0]['consent'];
type Read = ReturnType<typeof createSelectedPatternQuantityReader>;

/** Shared actual selected comparison owner and retained conversation. Each
 * test still supplies its own SQLite fixture, provider and fault/consent hook. */
export function createSelectedPatternTurnOwner(input: {
  database: SqlDatabase;
  storage: Storage;
  sessionId: string;
  provider: InMemoryFakeLanguageModelProvider;
  weeks: number;
  remoteProcessing: boolean;
  consent: Consent;
  tools?: Parameters<typeof createSelectedHealthPatternService>[0]['tools'];
  contextWindow?: typeof onDeviceContextWindow;
}) {
  const {
    database,
    storage,
    sessionId,
    provider,
    weeks,
    remoteProcessing,
    consent,
  } = input;
  const model = { providerId: provider.id, modelId: 'synthetic' };
  const createdAt = new Date(Date.UTC(2035, 0, 1 + 7 * weeks)).toISOString();
  const sessions = createRetainedPatternSessionFixture(
    storage,
    sessionId,
    model,
    createdAt,
  );
  return {
    sessions,
    createdAt,
    async activate() {
      const { id } = await activateRetainedPatternSessionFixture(
        sessions,
        sessionId,
      );
      const service = createSelectedHealthPatternService({
        selectedAi: async () => ({
          status: 'ready',
          ...model,
          provider,
          recipient: 'device',
          remoteProcessing,
          selection: model,
          option: {
            provider,
            modelId: model.modelId,
            displayName: 'Synthetic',
            privacyBoundary: remoteProcessing
              ? 'selected-context-remote'
              : 'on-device',
            availability: { status: 'available' },
            ...input.contextWindow,
          },
        }),
        consent,
        tools: input.tools ?? syntheticHealthPatternTools(),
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
      const readSelected = createSelectedPatternQuantityReader(database, {
        isCurrent,
        protectedDataAvailable: async () => true,
      });
      return {
        readSelected,
        id,
        async send(read: Read) {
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
          return settled;
        },
        async expectSaved(
          measured: number,
          settled: jest.Mock,
          read: Read,
          generate: unknown,
        ) {
          expect(settled).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'ready' }),
          );
          const ownCompletions = (
            await storage.listCompletionIdentities()
          ).filter(identity => identity.sessionId === sessionId);
          expect(ownCompletions).toHaveLength(1);
          const [stored] = ownCompletions;
          expect(stored).toBeDefined();
          expect(settled.mock.calls[0]?.[0]?.references).toHaveLength(
            2 * measured,
          );
          const [view] = await storage.readSessionPresentationMany(
            sessionId,
            0,
            [stored!.messageId],
          );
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
          await expectPatternInReportCatalogs(
            database,
            stored!.messageId,
            view,
          );
          expect(read).toHaveBeenCalledTimes(1);
          expect(generate).toHaveBeenCalledTimes(1);
          expect(
            sessions.getSnapshot().sessions.find(row => row.id === id)?.draft,
          ).toBe('Preserve this unsent draft.');
        },
      };
    },
  };
}

/** Use the same stock retained owner for the selected reader and the full
 * route fixture; each test still controls its own provider and source races. */
export function createRetainedPatternSessionFixture(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  sessionId: string,
  model: { providerId: string; modelId: string },
  createdAt: string,
) {
  return createConversationSessions({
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
}

export async function activateRetainedPatternSessionFixture(
  sessions: ReturnType<typeof createConversationSessions>,
  sessionId: string,
) {
  sessions.setRootConversationVisible(true);
  await sessions.synchronizeModel();
  const id = sessions.getSnapshot().activeId;
  const lease = { id: sessionId, version: 0 };
  expect(sessions.savedReportLease(id)).toEqual(lease);
  sessions.setDraft(id, 'Preserve this unsent draft.');
  return { id, lease };
}
