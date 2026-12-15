// Keyboard transitions intentionally hide style and expose the reserved edges.
jest.mock('react-native-safe-area-context', () =>
  require('./safeAreaEdgesMock').safeAreaEdgesMock(),
);
export {};
