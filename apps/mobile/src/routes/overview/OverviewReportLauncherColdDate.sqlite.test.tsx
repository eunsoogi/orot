import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  useConversationSessions,
  ConversationSessionsProvider,
} from '../../ragConversation/ConversationSessionsContext';
import { createConversationSessionRetention } from '../../ragConversation/conversationSessionRetention';
import { AppRuntimeActivation } from '../../appEntry/AppRuntimeActivation';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { expectOverviewSavedReportDate } from '../../aiFeatures/integration/testSupport/expectOverviewSavedReportDate';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import {
  OverviewOwnedArtifacts,
  useOverviewOwnedTemplates,
} from './OverviewOwnedArtifacts';
import { StartupOverviewReportPreparation } from './StartupOverviewReportPreparation';
import {
  createArchiveFixturePath,
  freshGuardedArchiveFixture,
} from './testSupport/freshGuardedArchiveFixture';
import {
  hideThenUndo,
  selectModel,
  withScene,
} from './testSupport/savedReportDisplayScene';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

const current = () => true;
const routeOwner = { isCurrent: current, subscribe: () => () => {} };
const noGeneration = jest.fn();
const services = {
  sendRagMessage: noGeneration,
} as unknown as AiFeatureServices;
const openSource = jest.fn();
const next = { providerId: 'other-provider', modelId: 'other-model' };
const summarySavedAt = '2037-08-19T00:00:00.000Z';

function Launchers() {
  const { summary, possibility } = useOverviewOwnedTemplates();
  return (
    <>
      {summary}
      {possibility}
    </>
  );
}

/** Open the actual Overview owner before runtime activation, then expose its live lease. */
test.each(['summary', 'possibility'] as const)(
  'keeps the stored %s launcher date across cold provider rollover and retires it on hide',
  mode =>
    withScene(async () => {
      const { path, cleanup } = createArchiveFixturePath();
      const stop = new AbortController();
      let seed: Awaited<ReturnType<typeof seedStartupSavedReport>> | undefined;
      let cold: ReturnType<typeof createHealthEvidenceTestDatabase> | undefined;
      let view: Awaited<ReturnType<typeof render>> | undefined;
      const kind = mode === 'summary' ? 'health-summary' : 'possibilities';
      const launcher = `overview-open-analysis-${kind}`;
      const noInlineCreate = () => {
        for (const id of [
          'overview-artifact-health-summary-create',
          'overview-create-possibility',
        ])
          expect(
            screen.queryByTestId(id, { includeHiddenElements: true }),
          ).toBeNull();
      };
      try {
        seed = await seedStartupSavedReport(mode, stop.signal, undefined, {
          databasePath: path,
        });
        const row = (
          await seed.database.execute(
            'SELECT session_id, created_at FROM conversation_artifacts',
          )
        ).rows[0];
        const savedSession = row?.session_id;
        if (
          typeof savedSession !== 'string' ||
          typeof row?.created_at !== 'string'
        )
          throw new Error('Missing saved artifact fixture.');
        const savedDate = mode === 'summary' ? summarySavedAt : row.created_at;
        if (mode === 'summary') {
          // Recreate a saved result and its conversation turn having different
          // dates, without changing the cited period, identity or provenance.
          expect(row.created_at.slice(0, 10)).not.toBe(savedDate.slice(0, 10));
          await seed.database.execute(
            "UPDATE symptom_summary_runs SET created_at = ?, result_json = json_set(result_json, '$.createdAt', ?)",
            [savedDate, savedDate],
          );
        }
        const liveLease = await seed.storage.continuousSession(
          next,
          'synthetic-other-provider',
          '2038-01-03T00:00:00.000Z',
          stop.signal,
        );
        expect(liveLease.id).not.toBe(savedSession);
        const retainedOptions = seed.sessionOptions();
        seed.close();
        seed = undefined;

        // Reopen a fresh SQLite connection under a different selected provider.
        cold = createHealthEvidenceTestDatabase(path);
        const { database } = freshGuardedArchiveFixture(cold.database);
        const storage = createConversationArtifactStorage(database);
        const options = {
          ...retainedOptions,
          retention: createConversationSessionRetention({
            openStorage: async () => storage,
            createId: () => 'unused-fixture-id',
            now: () => liveLease.updatedAt,
          }),
        };
        const isCurrentDatabase = (candidate: typeof database) =>
          candidate === database;
        const owner = { database, isCurrentDatabase };
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(isCurrentDatabase);
        selectModel(next);
        noGeneration.mockClear();
        let live!: ReturnType<typeof useConversationSessions>;
        function LeaseCapture() {
          live = useConversationSessions();
          return null;
        }
        const mountedOwner = (
          <ConversationSessionsProvider options={options}>
            <LeaseCapture />
            <OverviewOwnedArtifacts
              ownership={routeOwner}
              isCurrent={current}
              services={services}
              onOpenSource={openSource}
              prepare={undefined}
              dedicatedReportAnalysis
            >
              <Launchers />
            </OverviewOwnedArtifacts>
          </ConversationSessionsProvider>
        );
        const startupOwner = (
          <StartupOverviewReportPreparation owner={owner} summary possibility>
            {mountedOwner}
          </StartupOverviewReportPreparation>
        );
        const scene = (runtime: boolean, staged = true) => (
          <AppRuntimeActivation.Provider value={runtime}>
            {staged ? startupOwner : mountedOwner}
          </AppRuntimeActivation.Provider>
        );
        // Open the genuine route immediately after runtime activation, with
        // its real live lease intentionally not attached and no staged read.
        view = await render(scene(true, false));
        await fireEvent.press(screen.getByTestId(launcher));
        const detail = screen.getByTestId(`overview-analysis-${kind}`);
        expect(detail).toBeVisible();
        expect(noGeneration).not.toHaveBeenCalled();
        expect(
          within(detail).queryByText('아직 만든 분석이 없어요.'),
        ).toBeNull();
        const unknown = '저장한 분석이 있는지 아직 확인하지 못했어요.';
        expect(within(detail).getByText(unknown)).toBeVisible();
        await view.unmount();
        view = await render(scene(false));
        await expectOverviewSavedReportDate(kind, savedDate);
        noInlineCreate();
        expect(
          screen.getByTestId(`overview-analysis-launcher-${kind}-startup`),
        ).toBeVisible();
        await act(() =>
          live.attachExisting(
            liveLease.id,
            liveLease.version,
            liveLease.updatedAt,
          ),
        );
        await view.rerender(scene(true));
        expect(
          await screen.findByTestId(`overview-analysis-launcher-${kind}-live`),
        ).toBeVisible();
        await expectOverviewSavedReportDate(kind, savedDate);

        noInlineCreate();
        await fireEvent.press(screen.getByTestId(launcher));
        if (mode === 'summary') {
          const body = await screen.findByTestId('health-summary-card');
          expect(
            within(body).getByText('심박수 128 count/min 기록이 있어요.'),
          ).toBeVisible();
        } else {
          expect(await screen.findByText(answer.observations)).toBeVisible();
        }
        expect(noGeneration).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('overview-analysis-back'));
        noInlineCreate();
        await expectOverviewSavedReportDate(kind, savedDate);

        const [, month, day] = savedDate.slice(0, 10).split('-');
        await hideThenUndo(
          database,
          storage,
          savedSession,
          () =>
            waitFor(() =>
              expect(
                within(screen.getByTestId(launcher)).queryByText(
                  `${Number(month)}/${Number(day)}에 저장한 보고서`,
                ),
              ).toBeNull(),
            ),
          () => expectOverviewSavedReportDate(kind, savedDate),
        );
        expect(noGeneration).not.toHaveBeenCalled();
      } finally {
        await view?.unmount();
        stop.abort();
        seed?.close();
        cold?.close();
        cleanup();
      }
    }),
);
