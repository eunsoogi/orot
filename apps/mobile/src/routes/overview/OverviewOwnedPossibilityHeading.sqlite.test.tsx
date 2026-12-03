import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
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
