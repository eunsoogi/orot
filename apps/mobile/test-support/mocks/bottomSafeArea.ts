// Fixed home-indicator inset. Consumers that change the geometry opt into
// a measured or framed fixture instead.
jest.mock('../../src/navigation/MeasuredNavigationSurface', () =>
  require('../safeAreaMock').fixedSafeAreaMock(34),
);
export {};
