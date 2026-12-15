// Use the library preset only in suites that supply synthetic safe areas.
jest.mock('react-native-safe-area-context', () =>
  require('../safeAreaMock').safeAreaMock(),
);
export {};
