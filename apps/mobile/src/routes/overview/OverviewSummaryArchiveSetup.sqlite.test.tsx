import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

test('a cold Summary storage wrapper does not retire an independently in-flight Possibility on the same database', async () => {
  const previous = AppState.currentState;
  const f = await overviewHealthSummaryFixture();
  const { newStore, database, Screen } = await openFixture(f);
  const protection = installProtection();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    ...conversationExecutionNative()!,
    begin: async () => true,
    isActive: async () => true,
  });
  const { send, generate } = stockSender(f);
  const summary = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  const coldSummary = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  const possibility = newStore();
  const coldPossibility = newStore();
  const facade = agentMemoryDatabaseFacade(database);
  const nativeTransaction = facade.transaction;
  const props = {
    active: true,
    services: f.services,
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  let done: (() => Promise<void>)[] = [];
  let releasePossibility!: (value: boolean) => void;
  const possibilityHold = new Promise<boolean>(resolve => {
    releasePossibility = resolve;
  });
  try {
    AppState.currentState = 'active';
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(facade);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(owner => owner === facade);

    await summary.synchronizeModel();
    done.push((await render(<Summary {...props} store={summary} />)).unmount);
    await waitFor(() =>
      expect(
        screen.getByTestId('overview-artifact-health-summary-create'),
      ).toBeEnabled(),
    );

    await fireEvent.press(
      await screen.findByTestId('overview-artifact-health-summary-create'),
    );
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    await done.pop()!();
    const summaryLease = summary.savedReportLease(
      summary.getSnapshot().activeId,
    )!;
    await coldSummary.attachExisting(
      summaryLease.id,
      summaryLease.version,
      now,
    );

    await possibility.attachExisting('selected', 0, now);
    done.push(
      (await render(<Screen store={possibility} send={send} />)).unmount,
    );
    await waitFor(() =>
      expect(screen.getByTestId('overview-create-possibility')).toBeEnabled(),
    );

    await fireEvent.press(
      await screen.findByTestId('overview-create-possibility'),
    );
    expect(await screen.findByText(answer.observations)).toBeVisible();
    await done.pop()!();
    await coldPossibility.attachExisting('selected', 0, now);

    let possibilityEntered!: () => void;
    const waitingForPossibility = new Promise<void>(resolve => {
      possibilityEntered = resolve;
    });
    protection.probe.mockImplementationOnce(() => {
      possibilityEntered();
      return possibilityHold;
    });
    const mounted = await render(
      <>
        <Screen store={coldPossibility} send={send} />
        {null}
      </>,
    );
    done.push(mounted.unmount);
    await act(async () => waitingForPossibility);

    let schemaStatements = 0;
    const transaction = jest
      .spyOn(facade, 'transaction')
      .mockImplementation(operation =>
        nativeTransaction(async tx =>
          operation({
            ...tx,

            execute: (sql, args) => {
              if (
                sql.startsWith(
                  'CREATE TABLE IF NOT EXISTS conversation_artifact_generation',
                )
              )
                schemaStatements++;
              return tx.execute(sql, args);
            },
          }),
        ),
      );
    await mounted.rerender(
      <>
        <Screen store={coldPossibility} send={send} />
        <Summary {...props} store={coldSummary} />
      </>,
    );
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    await act(async () => releasePossibility(true));
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText('저장한 질병 가능성 보고서를 불러오지 못했어요.'),
    ).toBeNull();
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(schemaStatements).toBe(0);
    transaction.mockRestore();
  } finally {
    releasePossibility(true);
    for (const unmount of done.reverse()) await unmount();
    summary.dispose();
    coldSummary.dispose();
    possibility.dispose();
    coldPossibility.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
