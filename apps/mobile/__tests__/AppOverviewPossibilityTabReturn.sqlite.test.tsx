import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import App from '../App';
import * as AppAi from '../src/routes/AppConversationScene';
import { conversationSavedHistoryDisplayOption } from '../src/aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createAiFeatureServices } from '../src/aiFeatures/integration/featureServices';
import { consent } from '../src/aiFeatures/integration/featureServiceFixtures';
import { healthContextFixture } from '../src/aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../src/ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  openFixture,
  stockSender,
} from '../src/routes/overview/testSupport/overviewPossibilityFixture';
import { registerOverviewNativeSceneFixture } from '../src/routes/overview/testSupport/overviewNativeSceneFixture';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../src/storage/secureDatabase';
import * as possibility from '../src/generatedReports/readLatestOwnedPossibility';

jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../src/storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

registerOverviewNativeSceneFixture();

test('stock Overview keeps its generated possibility report on sibling tab return while protection holds', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const fixture = await healthContextFixture();
  const protection = installProtection(true);
  const data = await openFixture(fixture);
  const { send, generate } = stockSender(fixture);
  const actual = AppAi.useAppAiServices;
  const services = {
    ...createAiFeatureServices(consent, {}),
    sendRagMessage: send,
    conversationSessionOptions: () => ({
      ...data.sessionOptions(true),
      readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
        async () => data.storage,
      ),
    }),
  };
  const supplied = jest
    .spyOn(AppAi, 'useAppAiServices')
    .mockImplementation(dependencies => ({
      ...actual(dependencies),
      services,
    }));
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(data.database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === data.database);
  const read = jest.spyOn(possibility, 'readLatestOwnedPossibility');
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    view = await render(<App loadRecordings={async () => []} />);
    const create = 'overview-create-possibility';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    const overview = screen.getByTestId('overview-overview-sections');
    expect(
      await within(overview).findByText(answer.observations),
    ).toBeVisible();
    const reads = read.mock.calls.length;
    expect(reads).toBeGreaterThan(0);

    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(screen.getByTestId('records-title')).toBeVisible();
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(within(overview).getByText(answer.observations)).toBeVisible();
    expect(
      within(overview).queryByText(
        '저장한 질병 가능성 보고서를 확인하고 있어요.',
      ),
    ).toBeNull();
    expect(read).toHaveBeenCalledTimes(reads);
    expect(generate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    protection.probe.mockResolvedValue(false);
    await act(async () => protection.protect(false));
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(within(overview).queryByText(answer.observations)).toBeNull();
  } finally {
    await view?.unmount();
    supplied.mockRestore();
    read.mockRestore();
    fixture.close();
    AppState.currentState = phase;
  }
});
