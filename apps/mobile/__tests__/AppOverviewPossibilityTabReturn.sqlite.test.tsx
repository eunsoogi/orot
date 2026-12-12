import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import * as possibilityCard from '../src/routes/overview/OverviewPossibilityArtifact';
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

test('stock Overview keeps its generated possibility report on sibling tab return including after a lock event', async () => {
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
  const OriginalPossibilityCard = possibilityCard.OverviewPossibilityArtifact;
  const committedStates: string[] = [];
  const card = jest
    .spyOn(possibilityCard, 'OverviewPossibilityArtifact')
    .mockImplementation(function ObservedPossibilityCard(props) {
      // Record each committed state, including transient commits flushed by act.
      useLayoutEffect(() => {
        committedStates.push(props.artifact.state);
      });
      return <OriginalPossibilityCard {...props} />;
    });
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    view = await render(<App loadRecordings={async () => []} />);
    await fireEvent.press(
      await screen.findByTestId('overview-open-analysis-possibilities'),
    );
    const create = 'overview-create-possibility';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    const overview = screen.getByTestId('overview-analysis-possibilities');
    expect(
      await within(overview).findByText(answer.observations),
    ).toBeVisible();
    const reads = read.mock.calls.length;
    expect(reads).toBeGreaterThan(0);

    // The pushed analysis covers root tabs. Back restores the dashboard, whose
    // saved launcher is the retained report surface during a sibling-tab trip.
    expect(screen.queryByTestId('navigation-tab-records')).toBeNull();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    const savedStatus = () =>
      within(
        screen.getByTestId('overview-open-analysis-possibilities'),
      ).getByText(/에 저장한 보고서/);
    expect(savedStatus()).toBeVisible();
    expect(read).toHaveBeenCalledTimes(reads);
    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    expect(screen.getByTestId('records-title')).toBeVisible();
    committedStates.length = 0;
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(savedStatus()).toBeVisible();
    expect(committedStates).not.toContain('loading');
    expect(read).toHaveBeenCalledTimes(reads);
    expect(generate).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('navigation-tab-records'));
    protection.probe.mockResolvedValue(false);
    await act(async () => protection.protect(false));
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(savedStatus()).toBeVisible();
    expect(read).toHaveBeenCalledTimes(reads);
  } finally {
    await view?.unmount();
    supplied.mockRestore();
    card.mockRestore();
    read.mockRestore();
    fixture.close();
    AppState.currentState = phase;
  }
});
