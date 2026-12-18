import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { submitOverviewPrompt as submit } from '../testSupport/submitOverviewPrompt';

import { expectOverviewSavedReportDate } from '../testSupport/expectOverviewSavedReportDate';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { useOverviewOwnedTemplates } from '../../../routes/overview/OverviewOwnedArtifacts';
import { conversationIntentRequests } from '../conversationIntent';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { mountPossibilityReportFeature } from '../testSupport/possibilityFollowUpRoutingFixture';
import {
  conversationTemplateAdapters,
  routesRegeneration,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';

// The widget's saved-report reader opens the archive through this owner.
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
  const feature = await mountPossibilityReportFeature(ragRunner, {
    protectedMemoryOwner: true,
    mount: { home: () => <GlanceTemplates />, dedicatedReportAnalysis: true },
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
    await expectOverviewSavedReportDate('possibilities', saved?.createdAt);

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
