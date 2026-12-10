import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { useOverviewOwnedTemplates } from '../../../routes/overview/OverviewOwnedArtifacts';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import { conversationIntentRequests } from '../conversationIntent';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import {
  conversationTemplateAdapters,
  routesRegeneration,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
// The widget's saved-report reader opens the archive through this owner.
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();

const regenerate =
  '질병 가능성 보고서 다시 만들어 줘. 최근 심박 기록을 중심으로 봐 줘';
const aboutWidget = '질병 가능성 위젯은 어떤 기록을 근거로 써?';
const ordinaryAnswer = '저장된 건강 기록을 근거로 써요.';

/** The At a Glance root renders only its own Disease Possibility widget. */
function GlanceTemplates() {
  return <>{useOverviewOwnedTemplates().possibility}</>;
}

async function submit(prompt: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}

/** A typed regenerate request and the widget button reach the same
 * possibility conversation run once, render one structured report in the
 * widget, and commit one durable completion. A model-chosen ordinary
 * question stays an ordinary reply and does not start a report. */
test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    (['typed', 'widget'] as const).map(method => [adapter, method] as const),
  ),
)('%s At a Glance %s Disease Possibility request', async (adapter, method) => {
  jest.clearAllMocks();
  const model = syntheticPossibilityReportWorkflow();
  const transport = stockConversationTemplateTransport(
    adapter,
    (prompt, guidance) =>
      prompt === regenerate && routesRegeneration(guidance)
        ? 'possibilities'
        : 'ordinary',
    model.workflow,
  );
  // The possibility executor is the real conversation turn routed as a report
  // (widget choice or typed template); other turns get a synthetic reply.
  const isReport = (options: Parameters<typeof runRagConversationTurn>[0]) =>
    options.entryIntent === 'possibilities' &&
    (options.explicitPossibilityChoice === true ||
      options.typedPossibilityReport === true);
  const ragRunner = jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async (options, invocation) => {
    if (isReport(options)) return runRagConversationTurn(options, invocation);
    options.onValidatedEvidence?.([]);
    return { status: 'answer', answer: ordinaryAnswer, citations: [] };
  });
  const reports = () =>
    ragRunner.mock.calls.filter(([options]) => isReport(options));
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      const at = '2026-10-02T10:00:00Z';
      if (!(await repository.get('health_observation', reportObservation.id)))
        await repository.put('health_observation', {
          ...reportObservation,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      // The widget reads through the protected-read owner, as on device.
      const owner = guardedNativeDatabase(database);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === owner);
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        readHealthContext: createHealthContextReader(database),
        repository: {
          ...localData([]).data.repository,
          readRecord: repository.get.bind(repository),
        },
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
      };
      const dependencies = {
        ragRunner,
        loadLocalData: async () => data,
        externalQueryConsent: { authorize: async () => 'denied' as const },
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    },
    { home: () => <GlanceTemplates />, dedicatedReportAnalysis: true },
  );
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  const openAnalysis = () =>
    fireEvent.press(screen.getByTestId('overview-open-analysis-possibilities'));
  const closeAnalysis = () =>
    fireEvent.press(screen.getByTestId('overview-analysis-back'));
  const widget = () =>
    within(screen.getByTestId('overview-possibility-artifact'));
  try {
    await feature.mount();
    expect(screen.queryByTestId('overview-possibility-artifact')).toBeNull();
    await openAnalysis();
    expect(reports()).toHaveLength(0);
    await screen.findByText('아직 만든 분석이 없어요.');
    if (method === 'typed') {
      await closeAnalysis();
      await submit(regenerate);
      await openAnalysis();
    } else {
      const create = 'overview-create-possibility';
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
    }
    await waitFor(async () =>
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      ),
    );
    expect(await widget().findByText(answer.observations)).toBeVisible();
    expect(widget().getAllByText(answer.observations)).toHaveLength(1);
    expect(transport.proposals).toEqual(method === 'typed' ? [regenerate] : []);
    expect(reports()).toHaveLength(1);
    expect(model.finals()).toBe(1);
    // The typed text reaches the same executor as the widget's own request.
    expect(reports()[0]![0].question).toBe(
      method === 'typed'
        ? regenerate
        : conversationIntentRequests.possibilities,
    );
    const [completion] = await feature.storage().listCompletionIdentities();
    const saved = await feature.storage().read(completion!.messageId);
    expect(saved?.entryIntent).toBe('possibilities');
    expect(saved?.answer).toContain(answer.observations);
    expect(saved?.possibilityOriginal?.version).toBe(1);

    // The saved report reopens from storage in the same widget, without a new run.
    await feature.reopen();
    expect(saved?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const [, month, day] = saved!.createdAt.slice(0, 10).split('-');
    const launcher = within(
      screen.getByTestId('overview-open-analysis-possibilities'),
    );
    expect(
      await launcher.findByText(
        String(Number(month)) + '/' + String(Number(day)),
      ),
    ).toBeVisible();
    expect(launcher.queryByText('분석 화면 열기')).toBeNull();

    await openAnalysis();
    expect(await widget().findByText(answer.observations)).toBeVisible();
    expect(reports()).toHaveLength(1);
    expect(model.finals()).toBe(1);

    // Negative control: a question about the widget is an ordinary turn.
    await closeAnalysis();
    await submit(aboutWidget);
    await waitFor(() => expect(ragRunner).toHaveBeenCalledTimes(2));
    expect(ragRunner.mock.calls[1]![0].question).toBe(aboutWidget);
    expect(isReport(ragRunner.mock.calls[1]![0])).toBe(false);
    // The reopened conversation asks the model, which keeps it ordinary.
    expect(transport.proposals.at(-1)).toBe(aboutWidget);
    expect(reports()).toHaveLength(1);
    await openAnalysis();
    expect(widget().getAllByText(answer.observations)).toHaveLength(1);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
