import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import {
  conversationTemplateAdapters,
  routesRegeneration,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';
import { window } from '../testSupport/healthContextPersistenceFixture';
import { conversationIntentRequests } from '../conversationIntent';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { useOverviewOwnedTemplates } from '../../../routes/overview/OverviewOwnedArtifacts';
import type { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import type { runRagConversationTurn } from '../../../ragConversation/service';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../ragConversation/conversationExecutionNative');
// The widget reads saved Summaries through the protected archive owner.
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();

const regenerate =
  '건강 기록 요약 다시 만들어 줘. 심박수 변화 위주로 정리해 줘';
const aboutWidget = '건강 기록 요약 위젯은 어떤 기록을 보고 만들어?';
const ordinaryAnswer = '저장된 건강 기록을 기간별로 확인해요.';
const finding = '심박수 기록에서 확인한 합성 요약이에요.';
const card = 'health-summary-card';

/** Only the At a Glance root's own Health Summary widget is mounted. */
function GlanceTemplates() {
  return <>{useOverviewOwnedTemplates().summary}</>;
}

async function submit(prompt: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}

/** The At a Glance composer and its Health Summary widget button must reach
 * the same summary workflow once, render one card, and save one Summary that
 * reopens from storage. A model-chosen ordinary request stays ordinary. */
test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    (['typed', 'widget'] as const).map(method => [adapter, method] as const),
  ),
)('%s At a Glance %s Health Summary request', async (adapter, method) => {
  jest.clearAllMocks();
  const transport = stockConversationTemplateTransport(
    adapter,
    (prompt, guidance) =>
      prompt === regenerate && routesRegeneration(guidance)
        ? 'health-summary'
        : 'ordinary',
  );
  const ragRunner = jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async options => {
    options.onValidatedEvidence?.([]);
    return { status: 'answer', answer: ordinaryAnswer, citations: [] };
  });
  // The synthetic workflow reads the admitted period through the real bound
  // tool and cites it; provider, tools and persistence stay production code.
  const diseaseRunner = jest.fn<
    ReturnType<typeof runDiseaseHypothesisAnalysis>,
    Parameters<typeof runDiseaseHypothesisAnalysis>
  >(async (options, _inventory, invocation) => {
    const batch = await options.tools[0]!.search({
      operationRunId: 'summary',
      operationKey: 'read',
      input: { window, topics: ['measurements'] },
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 20480,
      signal: invocation!.signal!,
    });
    if ('status' in batch || !batch.items[0])
      throw new Error('Missing synthetic period');
    const item = batch.items[0];
    const value = {
      presentation: 'symptom_summary',
      hypotheses: [
        {
          title: '심박 기록',
          summary: finding,
          supportingEvidence: [item],
          contraryEvidence: [],
          missingData: [],
          uncertainty: '',
        },
      ],
    };
    return {
      status: 'workflow',
      result: {
        status: 'result',
        value,
        checkpoint: { evidenceReferences: [item] },
        citations: [item],
      },
    } as never;
  });
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      const inside = healthObservation(
        'inside',
        'heart_rate',
        '2026-10-01T01:00:00Z',
      );
      if (!(await repository.get('health_observation', inside.id)))
        await repository.put('health_observation', inside);
      const owner = agentMemoryDatabaseFacade(database);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === owner);
      const dependencies = {
        ragRunner,
        diseaseRunner,
        createOperationRunId: () => 'summary',
        externalQueryConsent: { authorize: async () => 'denied' as const },
        summaryStorage: async () => createSymptomSummaryStorage(database),
        loadLocalData: async () => ({
          ...localData([]).data,
          readHealthContext: createHealthContextReader(database),
          openConversationArtifactStorage: async () =>
            createConversationArtifactStorage(database),
        }),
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
    fireEvent.press(
      screen.getByTestId('overview-open-analysis-health-summary'),
    );
  const closeAnalysis = () =>
    fireEvent.press(screen.getByTestId('overview-analysis-back'));
  const expectCard = async () => {
    const widget = await screen.findByTestId(
      'overview-artifact-health-summary',
    );
    expect(await within(widget).findByTestId(card)).toBeVisible();
    expect(within(widget).getByText(finding)).toBeVisible();
  };
  try {
    await feature.mount();
    const create = 'overview-artifact-health-summary-create';
    expect(screen.queryByTestId(card)).toBeNull();
    await openAnalysis();
    expect(diseaseRunner).not.toHaveBeenCalled();
    // The saved-read path is wired: the empty widget offers its action.
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(
      screen.queryByText('저장한 건강 기록 요약을 불러오지 못했어요.'),
    ).toBeNull();
    if (method === 'typed') {
      await closeAnalysis();
      await submit(regenerate);
      await openAnalysis();
    } else await fireEvent.press(screen.getByTestId(create));
    await expectCard();
    expect(transport.proposals).toEqual(method === 'typed' ? [regenerate] : []);
    expect(diseaseRunner).toHaveBeenCalledTimes(1);
    // The typed text reaches the same workflow as the widget's own request.
    expect(diseaseRunner.mock.calls[0]![0].request).toBe(
      method === 'typed'
        ? regenerate
        : conversationIntentRequests['health-summary'],
    );
    expect(ragRunner).not.toHaveBeenCalled();
    await waitFor(async () =>
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      ),
    );
    const summaries = createSymptomSummaryStorage(feature.database());
    expect(await summaries.list()).toHaveLength(1);
    const [completion] = await feature.storage().listCompletionIdentities();
    const saved = await feature.storage().read(completion!.messageId);

    // Asking about the widget is an ordinary question, not a new Summary.
    await closeAnalysis();
    await submit(aboutWidget);
    await waitFor(() => expect(ragRunner).toHaveBeenCalledTimes(1));
    expect(ragRunner.mock.calls[0]![0].question).toBe(aboutWidget);
    expect(transport.proposals.at(-1)).toBe(aboutWidget);
    expect(diseaseRunner).toHaveBeenCalledTimes(1);

    // The saved Summary reopens from storage in the widget, without a new run.
    await feature.reopen();
    expect(saved?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const [, month, day] = saved!.createdAt.slice(0, 10).split('-');
    const launcher = within(
      screen.getByTestId('overview-open-analysis-health-summary'),
    );
    expect(
      await launcher.findByText(
        String(Number(month)) + '/' + String(Number(day)),
      ),
    ).toBeVisible();
    expect(launcher.queryByText('분석 화면 열기')).toBeNull();

    expect(screen.queryByTestId(card)).toBeNull();
    await openAnalysis();
    await expectCard();
    expect(diseaseRunner).toHaveBeenCalledTimes(1);
    expect(
      await createSymptomSummaryStorage(feature.database()).list(),
    ).toHaveLength(1);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
