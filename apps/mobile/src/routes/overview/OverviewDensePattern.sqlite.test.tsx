import type {
  HealthPatternReadOwner,
  ComparableHealthPattern,
} from './healthPatternScreenTypes';
import { useEffect } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { expectDensePatternSourceProof } from './testSupport/expectDensePatternSourceProof';
import {
  installDensePatternProtectedScene,
  seedDensePatternObservations,
} from './testSupport/seedDensePatternObservations';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import { prepareReportDatabase } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { initializeMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { createOwnedHealthPatternRoute } from '../../aiFeatures/integration/ownedHealthPatternRoute';
import { createPreparedHealthPatternSummaries } from '../../aiFeatures/integration/preparedHealthPatternSummary';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { bindCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../ragConversation/ConversationSessionsContext';
import { OverviewOwnedAnalysisRoute } from './OverviewOwnedAnalysisRoute';
import { t } from '../../i18n';
import { healthPatternQuestionCategory } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import { readHealthPatternSleepEpisodes } from '../../healthEvidence/healthContext/healthPatternSleepAggregate';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { eligibleHealthPatternPlans } from '../../healthEvidence/healthContext/healthPatternEligibility';
const live = () => true;
const owner = { isCurrent: live, subscribe: () => () => {} };
const foreground = (listener: (visible: boolean) => void) => {
  listener(true);
  return () => {};
};
type ModelBinding = (store: ReturnType<typeof useConversationSessions>) => void;
function RootModel({ bind }: { bind: ModelBinding }) {
  const store = useConversationSessions();
  useEffect(() => bind(store), [bind, store]);
  return null;
}
const rows = () => screen.queryAllByTestId(/^health-pattern-question-/u);
test.each([1, 2])(
  'mounted 8-week query delivers all independently supported categories with %i segments per observed night',
  async segments => {
    const weeks = 8;
    const f = openFinalSaveSqlite(true);
    const { restoreScene, setProtection } = installDensePatternProtectedScene();
    let dispose: (() => Promise<void>) | undefined;
    try {
      await prepareReportDatabase(f.database);
      const repository = createRecordRepository(f.database);
      const now = new Date();
      await seedDensePatternObservations(repository, now, segments);
      const storage = createConversationArtifactStorage(f.database);
      const sid = 'pattern-mounted';
      await storage.createSession(sid, await storage.currentGeneration());
      await initializeMemoryOnlyTempStore(f.database);
      const provider = new InMemoryFakeLanguageModelProvider({
        capabilities: { streaming: false },
      });
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementation(async request => {
          const presentation = JSON.stringify(request.messages).includes(
            'no-meaningful-difference',
          )
            ? 'no-meaningful-difference'
            : 'difference-first';
          return providerSuccess({
            text: JSON.stringify({
              type: 'result',
              value: { presentation },
              citations: ['e1'],
            }),
            finishReason: 'complete',
            toolCalls: [],
          });
        });
      const model = { providerId: provider.id, modelId: 'synthetic' };
      const owned = createOwnedHealthPatternRoute({
        selectedAi: async () => ({
          status: 'ready',
          ...model,
          provider,
          recipient: 'device',
          remoteProcessing: false,
          onDeviceSelectionWitness: {
            isCurrent: live,
            subscribe: () => () => {},
          },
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
      });
      const committed = createPreparedHealthPatternSummaries();
      const summary = jest.fn(committed.readCommittedHealthPatternSummary);
      const launched = jest.fn();
      let activeOwner: HealthPatternReadOwner | undefined;
      let sleepResult: ComparableHealthPattern | undefined;
      const services = {
        ...createAiFeatureServices({ authorize: async () => 'authorized' }, {}),
        readCommittedHealthPatternSummary: summary,
        healthPatternRoute: {
          async acquire(input: Parameters<typeof owned.acquire>[0]) {
            const op = await owned.acquire(input);
            activeOwner = op;
            return (
              op && {
                ...op,
                async launch(...args: Parameters<typeof op.launch>) {
                  const value = await op.launch(...args);
                  launched(args[0].plan, args[1], args[2].weeks, value.status);
                  if (
                    healthPatternQuestionCategory(args[0].plan) ===
                      'sleep:sleep' &&
                    (value.status === 'ready' ||
                      value.status === 'no-meaningful-difference')
                  )
                    sleepResult = value;
                  return value;
                },
              }
            );
          },
        },
      };
      bindCanonicalEvidenceOwner(() => f.database);
      let next = 0;
      const binding = Promise.withResolvers<Parameters<ModelBinding>[0]>();
      ({ unmount: dispose } = await render(
        <ConversationSessionsProvider
          subscribeRootConversationVisibility={foreground}
          options={{
            continuousSession: async () => ({
              id: sid,
              version: 0,
              model,
              updatedAt: now.toISOString(),
            }),
            retention: createConversationSessionRetention({
              openStorage: async () => storage,
              createId: () => 'pattern-mounted-' + ++next,
              now: () => now.toISOString(),
            }),
            restoreSession: async () => [],
          }}
        >
          <RootModel bind={binding.resolve} />
          <OverviewOwnedAnalysisRoute
            kind="health-summary"
            ownership={owner}
            isCurrent={live}
            services={services}
            onOpenSource={() => {}}
          />
        </ConversationSessionsProvider>,
      ));
      const store = await binding.promise;
      await act(() => store.synchronizeModel());
      await waitFor(() => expect(rows().length).toBeGreaterThanOrEqual(3));
      await fireEvent.press(
        screen.getByRole('tab', {
          name: t('healthPatterns.period', { weeks }),
        }),
      );
      await waitFor(() => expect(summary).toHaveBeenCalledTimes(2));
      const window = summary.mock.calls.at(-1)![0].window;
      const episodes = await readHealthPatternSleepEpisodes(
        f.database,
        healthContextDays(window),
        window,
      );
      expect(episodes.length).toBeGreaterThan(50);
      expect(episodes.every(episode => episode.memberCount === segments)).toBe(
        true,
      );
      const certified = await summary.mock.results.at(-1)?.value;
      const eligible = new Set(
        eligibleHealthPatternPlans(certified).map(
          healthPatternQuestionCategory,
        ),
      );
      expect([...eligible]).toEqual(
        expect.arrayContaining([
          'sleep:sleep',
          'weight:weight',
          'blood-pressure:blood-pressure',
        ]),
      );
      await waitFor(() => expect(rows()).toHaveLength(3));
      expect(generate).not.toHaveBeenCalled();
      const categories = new Set<string>();
      for (let index = 0; index < 3; index++) {
        await fireEvent.press(rows()[index]!);
        await waitFor(() => expect(launched).toHaveBeenCalledTimes(index + 1));
        const [plan, used, usedWeeks, status] = launched.mock.calls[index]!;
        expect([used, usedWeeks]).toEqual([window, weeks]);
        expect(['ready', 'no-meaningful-difference']).toContain(status);
        categories.add(healthPatternQuestionCategory(plan));
        expect(
          await screen.findByTestId('health-pattern-result'),
        ).toBeVisible();
      }
      expect([...categories].sort()).toEqual([
        'blood-pressure:blood-pressure',
        'sleep:sleep',
        'weight:weight',
      ]);
      expect(generate).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(generate.mock.calls)).not.toMatch(
        /sleep-\d+|synthetic\.watch/,
      );
      if (!sleepResult || !activeOwner) throw Error('Missing sleep owner');
      expect(sleepResult.references).toHaveLength(episodes.length);
      await expectDensePatternSourceProof(
        activeOwner,
        sleepResult,
        repository,
        segments,
        episodes,
        setProtection,
      );
    } finally {
      await dispose?.();
      bindCanonicalEvidenceOwner(() => undefined);
      restoreScene();
      f.close();
    }
  },
);
