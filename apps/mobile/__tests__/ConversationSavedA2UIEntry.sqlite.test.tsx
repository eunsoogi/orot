import { runMigrations } from '@orot/storage';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppRegistry, AppState, NativeModules } from 'react-native';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import { localData } from '../src/aiFeatures/integration/featureServiceFixtures';
import { openAiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { createConversationArtifactStorage } from '../src/storage/conversationArtifactStorage';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';

jest.mock('@op-engineering/op-sqlite', () => ({}));
jest.mock('react-native-get-random-values', () => ({}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../src/aiFeatures/integration/localData', () => ({
  openAiFeatureLocalData: jest.fn(),
}));
jest.mock('../src/storage/secureDatabase', () => ({
  ...jest.requireActual('../src/storage/secureDatabase'),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

// Mount the actual iOS fixture entry with only the database bridge replaced.
test('opening saved A2UI from the composer reaches the read-only History route', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const previousPhase = AppState.currentState;
  const previousControl = NativeModules.OrotTestControl;
  const register = jest.spyOn(AppRegistry, 'registerComponent');
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await runMigrations(f.database);
    const storage = createConversationArtifactStorage(f.database);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
    jest.mocked(openAiFeatureLocalData).mockResolvedValue({
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    });
    AppState.currentState = 'active';
    NativeModules.OrotTestControl = {};
    require('../e2e/conversationSavedA2UIEntry');
    const Entry = register.mock.calls.at(-1)?.[1]();
    if (!Entry) throw new Error('Saved A2UI fixture did not register.');
    view = await render(<Entry />);
    await fireEvent.press(
      await screen.findByTestId('conversation-composer-history'),
    );
    const history = within(
      await screen.findByTestId('conversation-read-only-transcript'),
    );
    expect(history.queryByTestId('rag-conversation-input')).toBeNull();
    const column = within(history.getByTestId('conversation-a2ui-column'));
    expect(column.getByText('Synthetic first paragraph.')).toBeVisible();
    expect(column.getByText('Synthetic second paragraph.')).toBeVisible();
    expect(history.getByText(/Original synthetic opening\./u)).toBeVisible();
    expect(history.getByText(/Original synthetic ending\./u)).toBeVisible();
    expect(
      screen.getByTestId('saved-layout-fixture-receipt'),
    ).toHaveTextContent('ready; source=0; link=0; send=0');
  } finally {
    await view?.unmount();
    register.mockRestore();
    NativeModules.OrotTestControl = previousControl;
    AppState.currentState = previousPhase;
    f.close();
  }
});
