import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  waitFor,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  ResolveArchivedCitationContext,
  type ResolveArchivedCitation,
} from '../../ragConversation/useArchivedCitationOpen';
import { reference } from '../../diseaseHypotheses/taskTestSupport';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import { overviewMetricStyles } from './overviewMetricStyles';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

test('the real Home owner gives a protected committed possibility the shared widget heading', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { database, newStore } = await openFixture(f);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === database);
  const { send, generate } = stockSender(f);
  const store = newStore();

  const owner = {
    active: true,
    isCurrent: () => true,
    store,
    services: { sendRagMessage: send, resolveArchivedCitation: jest.fn() },
    onOpenSource: jest.fn(),
  };
  function Home() {
    return useOverviewOwnedHealthWidgets(owner).possibility;
  }

  try {
    await store.attachExisting('selected', 0, now);
    const view = await render(<Home />);
    try {
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      const heading = within(
        screen.getByTestId('overview-artifact-possibilities-heading'),
      );
      expect(heading.getByRole('header', { name: '질병 가능성' })).toHaveStyle(
        overviewMetricStyles.widgetTitle,
      );
      const icon = heading.getByTestId(
        'overview-artifact-possibilities-heading-icon',
      );
      expect(icon.children[0]).toHaveProp(
        'symbolName',
        'doc.text.magnifyingglass',
      );
      expect(generate).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('overview-create-possibility')).toBeEnabled();
    } finally {
      await view.unmount();
    }
  } finally {
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});

// Exercise the stock admission reader with the same native scene contract.
let restoreOverviewScene: (() => void) | undefined;
beforeEach(() => {
  restoreOverviewScene = installOverviewNativeSceneFixture().restore;
});
afterEach(() => restoreOverviewScene?.());

test('an in-flight original cannot open after the Possibility action owner retires', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { database, newStore } = await openFixture(f);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(value => value === database);
  const { send } = stockSender(f);
  const store = newStore();
  let canAct = true;
  const selected = {
    kind: 'detail',
    reference,
    owner: {
      sessionId: 'selected',
      sessionVersion: 0,
      requestId: 'original',
      operationRunId: 'original',
    },
  } as const;
  const deferred =
    Promise.withResolvers<Awaited<ReturnType<ResolveArchivedCitation>>>();
  const resolve = jest
    .fn<
      ReturnType<ResolveArchivedCitation>,
      Parameters<ResolveArchivedCitation>
    >()
    .mockResolvedValueOnce(selected)
    .mockImplementationOnce(() => deferred.promise);
  const onOpenSource = jest.fn();
  const owner = {
    active: true,
    isCurrent: () => true,
    actionsCurrent: () => canAct,
    store,
    services: { sendRagMessage: send, resolveArchivedCitation: resolve },
    onOpenSource,
  };
  function Home() {
    return useOverviewOwnedHealthWidgets(owner).possibility;
  }
  try {
    await store.attachExisting('selected', 0, now);
    const view = await render(
      <ResolveArchivedCitationContext.Provider value={resolve}>
        <Home />
      </ResolveArchivedCitationContext.Provider>,
    );
    try {
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      const source = await screen.findByTestId(
        'generated-report-source-citation-0',
      );
      expect(
        within(screen.getByTestId('conversation-a2ui-card')).queryByTestId(
          'generated-report-source-citation-0',
        ),
      ).toBeNull();
      expect(screen.queryByText('저장됨')).toBeNull();
      await fireEvent.press(source);
      await waitFor(() =>
        expect(onOpenSource).toHaveBeenCalledWith(reference, selected.owner),
      );
      await fireEvent.press(source);
      await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2));
      // Retire only the action authority, as a native route can do before the next paint.
      canAct = false;
      await act(async () => deferred.resolve(selected));
      expect(onOpenSource).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  } finally {
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
