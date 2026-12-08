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
const empty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';

/** A failed or cancelled widget run keeps its entry only for the widget's
 * own retry. A typed turn after it asks the shared router, is saved as an
 * ordinary reply, and is never shown as a possibility report. */
test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    (['failure', 'cancel'] as const).map(ending => [adapter, ending] as const),
  ),
)('%s typed turn after a %s widget run', async (adapter, ending) => {
  jest.clearAllMocks();
  const model = syntheticPossibilityFollowUpModel();
  const transport = stockConversationTemplateTransport(
    adapter,
    () => 'ordinary',
    model.workflow,
  );
  const isReport = (options: Parameters<typeof runRagConversationTurn>[0]) =>
    options.entryIntent === 'possibilities' &&
    (options.explicitPossibilityChoice === true ||
      options.typedPossibilityReport === true);
  let endFirstReport = true;
  const ragRunner = jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async (options, invocation) => {
    if (isReport(options)) {
      if (!endFirstReport) return runRagConversationTurn(options, invocation);
      endFirstReport = false;
      if (ending === 'failure')
        return { status: 'failure', kind: 'provider_unavailable' };
      // Held until the user stops it from the composer.
      await new Promise<void>(resolve => {
        if (invocation?.signal?.aborted) resolve();
        invocation?.signal?.addEventListener('abort', () => resolve());
      });
      return { status: 'failure', kind: 'cancelled' };
    }
    options.onValidatedEvidence?.([]);
    return { status: 'answer', answer: ordinaryAnswer, citations: [] };
  });
  const reports = () =>
    ragRunner.mock.calls.filter(([options]) => isReport(options));
  const feature = await mountPossibilityFollowUpFeature(ragRunner);
  const widget = () =>
    within(screen.getByTestId('overview-possibility-artifact'));
  const create = 'overview-create-possibility';
  const send = 'rag-conversation-send';
  const pressCreate = async () => {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
  };
  try {
    await feature.mount();
    await screen.findByText(empty);
    await pressCreate();
    await waitFor(() => expect(reports()).toHaveLength(1));
    if (ending === 'cancel') {
      // The busy composer's button stops the running request.
      await fireEvent.press(
        await screen.findByTestId('rag-conversation-cancel'),
      );
    }
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(0);

    // The next typed turn asks the router and stays an ordinary reply.
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      followUp,
    );
    await waitFor(() =>
      expect(screen.getByTestId(send).props.disabled).toBe(false),
    );
    await act(async () => {
      screen.getByTestId(send).props.onComposerPress();
    });
    await waitFor(async () =>
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      ),
    );
    expect(transport.proposals).toEqual([followUp]);
    expect(ragRunner.mock.calls.at(-1)![0].question).toBe(followUp);
    expect(ragRunner.mock.calls.at(-1)![0].entryIntent).not.toBe(
      'possibilities',
    );
    const [typed] = await feature.storage().listCompletionIdentities();
    const saved = await feature.storage().read(typed!.messageId);
    expect(saved?.answer).toContain(ordinaryAnswer);
    expect(saved?.entryIntent).toBeUndefined();
    expect(reports()).toHaveLength(1);
    expect(model.finals()).toBe(0);

    // Reopened, the ordinary reply is not a report.
    await feature.reopen();
    expect(await widget().findByText(empty)).toBeVisible();
    expect(widget().queryByText(ordinaryAnswer, { exact: false })).toBeNull();

    // The widget's own retry still runs, saves and shows one report.
    await pressCreate();
    await waitFor(async () =>
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        2,
      ),
    );
    expect(await widget().findByText(answer.observations)).toBeVisible();
    expect(widget().getAllByText(answer.observations)).toHaveLength(1);
    expect(reports()).toHaveLength(2);
    expect(model.finals()).toBe(1);
    expect(transport.proposals).toEqual([followUp]);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
