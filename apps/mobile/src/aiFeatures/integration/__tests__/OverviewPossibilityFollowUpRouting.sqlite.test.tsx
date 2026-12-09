import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { conversationIntentRequests } from '../conversationIntent';
import {
  mountPossibilityFollowUpFeature,
  syntheticPossibilityFollowUpModel,
} from '../testSupport/possibilityFollowUpRoutingFixture';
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
const reopenedFollowUp = '어제 심박 기록도 알려 줘.';

/** A typed turn after the widget's report runs through the shared template
 * router; only the report run is saved and shown as the latest report. */
test.each(conversationTemplateAdapters)(
  '%s routes a typed turn after the Disease Possibility widget run',
  async adapter => {
    jest.clearAllMocks();
    const model = syntheticPossibilityFollowUpModel();
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'ordinary',
      model.workflow,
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
    const feature = await mountPossibilityFollowUpFeature(ragRunner);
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
      await screen.findByText(
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
      );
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
      expect(model.finals()).toBe(1);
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
      expect(model.finals()).toBe(1);
      const typed = (await feature.storage().listCompletionIdentities()).find(
        row => row.messageId !== report!.messageId,
      );
      const savedTyped = await feature.storage().read(typed!.messageId);
      expect(savedTyped?.answer).toContain(ordinaryAnswer);
      expect(savedTyped?.entryIntent).toBeUndefined();
      expect(widget().getAllByText(answer.observations)).toHaveLength(1);
      expect(widget().queryByText(ordinaryAnswer, { exact: false })).toBeNull();

      // Reopening shows the real report, not the ordinary reply.
      await feature.reopen();
      expect(await widget().findByText(answer.observations)).toBeVisible();
      expect(widget().queryByText(ordinaryAnswer, { exact: false })).toBeNull();
      expect(reports()).toHaveLength(1);
      expect(model.finals()).toBe(1);

      // In the reopened session, a new widget run and the typed turn after
      // it: the run is one report, and the typed turn asks the router.
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
      await waitFor(async () =>
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          3,
        ),
      );
      expect(reports()).toHaveLength(2);
      expect(model.finals()).toBe(2);
      expect(transport.proposals).toEqual([followUp]);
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
      expect(reports()).toHaveLength(2);
      expect(model.finals()).toBe(2);
      expect(widget().getAllByText(answer.observations)).toHaveLength(1);
      expect(widget().queryByText(ordinaryAnswer, { exact: false })).toBeNull();
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
