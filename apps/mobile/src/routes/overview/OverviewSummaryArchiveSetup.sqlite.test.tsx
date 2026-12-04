import * as possibilityReader from '../../generatedReports/readLatestOwnedPossibility';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import type { SqlDatabase } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import {
  createArchiveFixturePath,
  freshGuardedArchiveFixture,
} from './testSupport/freshGuardedArchiveFixture';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';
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
const currentScreen = () => true;
function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}
test.each(['warm-reopen', 'cold-primary'] as const)(
  'shared protected setup does not retire a Possibility (%s)',
  async mode => {
    const previous = AppState.currentState;
    const { path, cleanup } = createArchiveFixturePath();
    const f = await overviewHealthSummaryFixture(path);
    let seedClosed = false;
    let reopened:
      ReturnType<typeof createHealthEvidenceTestDatabase> | undefined;
    const { newStore, database, Screen } = await openFixture(f);
    installProtection();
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
    let restoreRead: (() => void) | undefined;
    let releasePossibility!: () => void;
    const possibilityHold = new Promise<void>(resolve => {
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
      if (mode === 'cold-primary') {
        f.close();
        seedClosed = true;
        reopened = createHealthEvidenceTestDatabase(path);
        const { database: fresh, setupCount } = freshGuardedArchiveFixture(
          reopened.database,
        );
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(fresh);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(owner => owner === fresh);
        const current = (owner: SqlDatabase) =>
          isCurrentLocalAgentMemoryDatabase(owner);
        function ColdPossibility() {
          return (
            <OverviewPossibilityArtifact
              artifact={useOverviewPossibilityArtifact({
                active: true,
                store: coldPossibility,
                isCurrent: currentScreen,
                openDatabase: openLocalConversationArchiveDatabase,
                isCurrentDatabase: current,
              })}
              onOpenCitation={jest.fn()}
            />
          );
        }
        done.push(
          (
            await render(
              <>
                <ColdPossibility />
                <Summary {...props} store={coldSummary} />
              </>,
            )
          ).unmount,
        );
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
        expect(await screen.findByText(answer.observations)).toBeVisible();
        expect(setupCount()).toBe(1);
        expect(f.synthesize).toHaveBeenCalledTimes(1);
        expect(generate).toHaveBeenCalledTimes(1);
        return;
      }
      let possibilityEntered!: () => void;
      const waitingForPossibility = new Promise<void>(resolve => {
        possibilityEntered = resolve;
      });
      const actual = possibilityReader.readLatestOwnedPossibility;
      const heldRead = jest.spyOn(
        possibilityReader,
        'readLatestOwnedPossibility',
      );
      restoreRead = () => heldRead.mockRestore();
      heldRead.mockImplementationOnce(async (...args) => {
        possibilityEntered();
        await possibilityHold;
        return actual(...args);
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
      await act(async () => releasePossibility());
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByText('저장한 질병 가능성 보고서를 불러오지 못했어요.'),
      ).toBeNull();
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(schemaStatements).toBe(0);
      transaction.mockRestore();
    } finally {
      releasePossibility();
      restoreRead?.();
      for (const unmount of done.reverse()) await unmount();
      summary.dispose();
      coldSummary.dispose();
      possibility.dispose();
      coldPossibility.dispose();
      AppState.currentState = previous;
      if (!seedClosed) f.close();
      reopened?.close();
      cleanup();
    }
  },
);
// Exercise the stock admission reader with the same native scene contract.
let restoreOverviewScene: (() => void) | undefined;
beforeEach(() => {
  restoreOverviewScene = installOverviewNativeSceneFixture().restore;
});
afterEach(() => restoreOverviewScene?.());
