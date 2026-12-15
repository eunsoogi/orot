import { AppState, type AppStateStatus } from 'react-native';

const previousPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = previousPhase;
  jest.restoreAllMocks();
});

export function phases() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((kind, listener) => {
      if (kind === 'change') listeners.add(listener);
      return {
        remove: () => {
          listeners.delete(listener);
        },
      };
    });
  return (phase: AppStateStatus) => {
    AppState.currentState = phase;
    for (const notify of [...listeners]) notify(phase);
  };
}
