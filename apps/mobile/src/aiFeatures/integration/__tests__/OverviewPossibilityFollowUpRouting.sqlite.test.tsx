import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import { conversationIntentRequests } from '../conversationIntent';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { window } from '../testSupport/healthContextPersistenceFixture';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();

const followUp = '수면 기록은 요즘 어때?';
const ordinaryAnswer = '최근 수면 기록은 평소와 비슷해요.';
// An earlier build kept the widget's entry for this typed turn and saved its
// ordinary reply as a possibility answer without a report receipt.
const storedFollowUp = '오늘 걸음 수는 어때?';
const storedOrdinaryAnswer = '오늘 걸음 수는 어제와 비슷해요.';
const reopenedFollowUp = '어제 심박 기록도 알려 줘.';

function requestEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length === 1) return ids[0];
    }
    if (!text.startsWith('{')) continue;
    const payload = JSON.parse(text) as {
      records?: { evidenceId?: string; content?: string }[];
    };
    const source = payload.records?.find(row =>
      row.content?.startsWith('health_context: '),
    );
    if (source?.evidenceId) return source.evidenceId;
  }
}

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** A typed turn after the widget's report runs through the shared template
 * router, and only a real report run is shown as the latest report. */
test.each(conversationTemplateAdapters)(
  '%s routes a typed turn after the Disease Possibility widget run',
  async adapter => {
    jest.clearAllMocks();
    let final = 0;
    let opening = 0;
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'ordinary',
      ({ messages, tools }) => {
        const source = requestEvidence(messages);
        if (source) {
          final++;
          const response: JsonObject = {
            type: 'result',
            value: { answerKind: 'grounded', answer },
            citations: [source],
          };
          return {
            ...complete(JSON.stringify(response)),
            structuredOutput: response,
          };
        }
        if (tools?.some(tool => tool.name === 'local-health-context'))
          return {
            text: '',
            toolCalls: [
              {
                id: 'synthetic-health-context',
                name: 'local-health-context',
                arguments: { window, topics: ['measurements'] },
              },
            ],
            finishReason: 'tool_calls',
          };
        return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
      },
    );
    // Report runs (widget choice or typed template) use the real
    // conversation turn; other turns get a synthetic ordinary reply.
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
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(candidate => candidate === database);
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
      { archiveOwner: true, overview: true },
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
    const widget = () =>
      within(screen.getByTestId('overview-possibility-artifact'));
    const submit = async (prompt: string) => {
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        prompt,
      );
      await waitFor(() =>
        expect(screen.getByTestId('rag-conversation-send').props.disabled).toBe(
          false,
        ),
      );
      await act(async () => {
        screen.getByTestId('rag-conversation-send').props.onComposerPress();
      });
    };
    try {
      await feature.mount();
      await screen.findByText('아직 저장된 질병 가능성 보고서가 없어요.');
      const create = 'overview-create-possibility';
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          1,
        ),
      );
      // The widget runs, shows and saves its report once, with no proposal.
      expect(await widget().findByText(answer.observations)).toBeVisible();
      expect(widget().getAllByText(answer.observations)).toHaveLength(1);
      expect(reports()).toHaveLength(1);
      expect(reports()[0]![0].question).toBe(
        conversationIntentRequests.possibilities,
      );
      expect(final).toBe(1);
      expect(transport.proposals).toEqual([]);
      const [report] = await feature.storage().listCompletionIdentities();
      const savedReport = await feature.storage().read(report!.messageId);
      expect(savedReport?.entryIntent).toBe('possibilities');
      expect(savedReport?.possibilityOriginal?.version).toBe(1);

      // The next typed turn in the same session asks the shared router.
      await submit(followUp);
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          2,
        ),
      );
      expect(transport.proposals).toEqual([followUp]);
      expect(ragRunner).toHaveBeenCalledTimes(2);
      expect(ragRunner.mock.calls[1]![0].question).toBe(followUp);
      expect(reports()).toHaveLength(1);
      expect(final).toBe(1);
      const typed = (await feature.storage().listCompletionIdentities()).find(
        row => row.messageId !== report!.messageId,
      );
      const savedTyped = await feature.storage().read(typed!.messageId);
      expect(savedTyped?.answer).toContain(ordinaryAnswer);
      expect(savedTyped?.entryIntent).toBeUndefined();
      expect(widget().getAllByText(answer.observations)).toHaveLength(1);
      expect(widget().queryByText(ordinaryAnswer, { exact: false })).toBeNull();

      // An ordinary reply an earlier build saved under the widget's entry
      // (no report receipt) stays as saved and is not shown as the report.
      const storage = feature.storage();
      const identity = {
        id: 'synthetic-saved-follow-up',
        sessionId: savedReport!.sessionId,
        sessionVersion: (await storage.activeSessionVersion(
          savedReport!.sessionId,
        ))!,
        question: storedFollowUp,
        createdAt: new Date(
          Date.parse(savedTyped!.createdAt) + 1000,
        ).toISOString(),
      };
      await storage.startRequest(identity);
      await storage.append({
        ...savedTyped!,
        ...identity,
        answer: storedOrdinaryAnswer,
        entryIntent: 'possibilities',
      });
      const before = await storage.read(identity.id);
      expect(before).toMatchObject({
        entryIntent: 'possibilities',
        answer: storedOrdinaryAnswer,
      });
      expect(before?.possibilityOriginal).toBeUndefined();

      // Reopening shows the real report, not either ordinary reply.
      await feature.reopen();
      expect(await widget().findByText(answer.observations)).toBeVisible();
      expect(widget().queryByText(ordinaryAnswer, { exact: false })).toBeNull();
      expect(
        widget().queryByText(storedOrdinaryAnswer, { exact: false }),
      ).toBeNull();
      expect(reports()).toHaveLength(1);
      expect(final).toBe(1);
      // Display only: the saved rows are neither deleted nor rewritten.
      expect(await feature.storage().read(identity.id)).toEqual(before);
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        3,
      );

      // A typed turn in the reopened session also asks the router.
      await submit(reopenedFollowUp);
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          4,
        ),
      );
      expect(transport.proposals).toEqual([followUp, reopenedFollowUp]);
      expect(ragRunner.mock.calls.at(-1)![0].question).toBe(reopenedFollowUp);
      expect(ragRunner.mock.calls.at(-1)![0].entryIntent).not.toBe(
        'possibilities',
      );
      expect(reports()).toHaveLength(1);
      expect(final).toBe(1);
      expect(widget().getAllByText(answer.observations)).toHaveLength(1);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
