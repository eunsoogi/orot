// Fixed home-indicator inset. Consumers that change the geometry opt into
// a measured or framed fixture instead.
jest.mock('react-native-safe-area-context', () =>
  require('../safeAreaMock').fixedSafeAreaMock(34),
);
export {};
