import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import {
  conversationTemplateAdapters,
  routesRegeneration,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import {
  openDailyReportDatabase,
  openDailyReportPresentationOwner,
} from '../openDailyReportDatabase';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { useOverviewOwnedTemplates } from '../../../routes/overview/OverviewOwnedArtifacts';
import type { AiFeatureLocalData } from '../localData';
import type { runRagConversationTurn } from '../../../ragConversation/service';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../ragConversation/conversationExecutionNative');
// The Daily widget and generator open the protected report store lazily.
jest.mock('../openDailyReportDatabase');
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();

const regenerate =
  '일일 요약 다시 만들어 줘. 오늘 심박수 기록 위주로 정리해 줘';
const aboutWidget = '일일 요약 위젯은 어떤 기록을 보고 만들어?';
const ordinaryAnswer = '오늘 저장된 건강 기록을 확인해요.';
const overviewTakeaway =
  /오늘 심박수 기록에서 먼저 살펴볼 신호는 찾지 못했어요/;
const body = 'overview-artifact-daily-report-body';

/** Only the At a Glance root's own Daily Report widget is mounted. */
function GlanceTemplates() {
  return <>{useOverviewOwnedTemplates().daily}</>;
}

/** The report selects its first prepared fact; other calls are plain text. */
function dailyWorkflow(request: {
  messages: readonly { role: string; content?: unknown }[];
}): LanguageModelResponse {
  const message = request.messages.find(item => item.role === 'user');
  let facts: unknown;
  try {
    if (typeof message?.content === 'string')
      facts = JSON.parse(message.content).facts;
  } catch {
    /* The optional opening is plain text. */
  }
  return {
    text: Array.isArray(facts) ? '{"indexes":[0]}' : 'ALLOW',
    finishReason: 'complete',
    toolCalls: [],
  };
}

async function submit(prompt: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}

/** The At a Glance composer and its Daily Report widget button must reach
 * the same report executor once, render one report, and save one revision
 * that reopens from storage. A model-chosen ordinary request stays ordinary. */
test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    (['typed', 'widget'] as const).map(method => [adapter, method] as const),
  ),
)('%s At a Glance %s Daily Report request', async (adapter, method) => {
  jest.clearAllMocks();
  const transport = stockConversationTemplateTransport(
    adapter,
    (prompt, guidance) =>
      prompt === regenerate && routesRegeneration(guidance)
        ? 'daily-report'
        : 'ordinary',
    dailyWorkflow,
  );
  const ragRunner = jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async options => {
    options.onValidatedEvidence?.([]);
    return { status: 'answer', answer: ordinaryAnswer, citations: [] };
  });
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  // Records every report run and every conversation send across reopen.
  const start = jest.fn();
  const sent = jest.fn();
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      const now = new Date(Date.now() - 1000).toISOString();
      if (!(await repository.get('health_observation', reportObservation.id)))
        await repository.put('health_observation', {
          ...reportObservation,
          effectiveAt: now,
          recordedAt: now,
          ingestedAt: now,
        });
      // Generation and the widget's saved read use this same SQLite file.
      jest.mocked(openDailyReportDatabase).mockResolvedValue(database);
      jest
        .mocked(openDailyReportPresentationOwner)
        .mockResolvedValue({ database, current: () => true });
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        repository: {
          ...localData([]).data.repository,
          readRecord: repository.get.bind(repository),
        },
        manualHistory: createManualHistoryRepository(database),
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
        summaryArtifactDiscovery: async registry =>
          createSummaryArtifactDiscovery({
            database,
            storage: createSymptomSummaryStorage(database),
            registry,
            data,
          }),
      };
      const dependencies = {
        ragRunner,
        externalQueryConsent: { authorize: async () => 'denied' as const },
        loadLocalData: async () => data,
      };
      const services = createAiFeatureServices(consent, dependencies);
      // Both entries share this one report executor and conversation sender.
      const report = services.dailyReport;
      if (!report) throw new Error('The Daily Report feature is required.');
      const run = report.start.bind(report);
      jest
        .spyOn(report, 'start')
        .mockImplementation((...args: Parameters<typeof run>) => {
          start(...args);
          return run(...args);
        });
      const send = services.sendRagMessage;
      services.sendRagMessage = (...args) => {
        sent(...args);
        return send(...args);
      };
      return { services, dependencies, consent };
    },
    { home: () => <GlanceTemplates /> },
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
  const revisions = async () =>
    (
      await feature
        .database()
        .execute('SELECT COUNT(*) AS count FROM daily_report_revisions')
    ).rows[0]!.count;
  try {
    await feature.mount();
    const create = 'overview-artifact-daily-report-create';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(
      screen.queryByText('저장한 일일 보고서를 불러오지 못했어요.'),
    ).toBeNull();
    if (method === 'typed') await submit(regenerate);
    else await fireEvent.press(screen.getByTestId(create));

    expect(await screen.findByTestId(body)).toBeVisible();
    await waitFor(() =>
      expect(screen.getAllByText(overviewTakeaway)).toHaveLength(1),
    );
    expect(screen.getAllByTestId(body)).toHaveLength(1);
    expect(transport.proposals).toEqual(method === 'typed' ? [regenerate] : []);
    expect(start).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledTimes(1);
    // The typed text, not the widget's fixed title, is the turn's request.
    expect(sent.mock.calls[0]![0]).toBe(
      method === 'typed' ? regenerate : '일일 보고서',
    );
    expect(ragRunner).not.toHaveBeenCalled();
    expect(await revisions()).toBe(1);
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);

    await submit(aboutWidget);
    await waitFor(() => expect(ragRunner).toHaveBeenCalledTimes(1));
    expect(ragRunner.mock.calls[0]![0].question).toBe(aboutWidget);
    expect(transport.proposals.at(-1)).toBe(aboutWidget);
    expect(start).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId(body)).toHaveLength(1);

    // The saved revision reopens in the same widget, without a new run.
    await feature.reopen();
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(screen.getByText(overviewTakeaway)).toBeVisible();
    expect(start).toHaveBeenCalledTimes(1);
    expect(await revisions()).toBe(1);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
