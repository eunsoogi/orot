import '../../../../test-support/mocks/conversationExecution';
import '../../../routes/overview/testSupport/mockContextualOpening';
import { AppState } from 'react-native';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';

/** The app-lifetime owners that `saveGeneratedVisitQuestions` needs replaced.
 * Import this before the scene. Every test runs in the foreground at the time
 * of the fixture. */
jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
    'openLocalAgentMemoryDatabase',
    'isCurrentLocalRecordRepository',
    'isCurrentLocalAgentMemoryDatabase',
  ),
);
// Jest cannot run these two lazy imports. They load the same production module.
jest.mock('../visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../../agent/visitQuestions/localContext'),
}));
jest.mock('../../../agent/visitQuestions/secureDatabaseLoader', () => ({
  loadSecureDatabaseModule: async () =>
    require('../../../storage/secureDatabase'),
}));
jest.mock('../../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend: {
    prepare: async (_id: string, progress: (a: number, b: number) => void) =>
      progress(1, 1),
    cancel: () => {},
    // One equal unit vector for every text: the search finds all of them.
    embedBatch: async (texts: string[]) =>
      texts.map(() => Array.from({ length: 384 }, () => 1 / Math.sqrt(384))),
  },
}));

const priorState = AppState.currentState;
beforeEach(() => {
  installFingerprint();
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
});
