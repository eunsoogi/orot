import { AppState } from 'react-native';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';

/** Register the shared Overview Visit reply environment before mounting. */
export function installOverviewVisitReplyLifecycle() {
  const priorState = AppState.currentState;
  beforeAll(installFingerprint);
  beforeEach(() => {
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
  });
  afterEach(() => {
    AppState.currentState = priorState;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
}
