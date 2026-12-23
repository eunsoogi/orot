import type { SqlDatabase } from '@orot/storage';
import { render, screen } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { readSavedLocalMemoryDatabase } from '../savedLocalMemories';
import {
  memoryMarkers,
  openStoredMemoryKinds,
} from '../testSupport/storedMemoryKinds';

let mockDatabase: SqlDatabase | undefined;
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);
jest.mock('../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend:
    require('../testSupport/storedMemoryKinds').statementFirstEmbedding(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => undefined,
  }),
}));

test('the Memory screen keeps showing a stored statement while the app is left and locked', async () => {
  const f = await openStoredMemoryKinds(database => {
    mockDatabase = database;
  });
  const app = captureDisplayTransitions();
  const commits = monitorDisplayCommits();
  const load = jest.fn(() =>
    readSavedLocalMemoryDatabase(f.database, () => true),
  );
  const view = await render(
    <SavedMemoryBrowser
      load={load}
      ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
    />,
    { wrapper: commits.wrapper },
  );
  try {
    const word = new RegExp(memoryMarkers.statement, 'u');
    const shown = await screen.findByText(word);
    const stable = () => {
      expect(screen.getByText(word)).toBe(shown);
      expect(load).toHaveBeenCalledTimes(1);
    };
    commits.watch(stable);
    await exerciseDisplayTransitions(app, stable);
  } finally {
    commits.stop();
    await view.unmount();
    app.restore();
    await f.close();
  }
});
