// Supply the existing synthetic measured geometry only in opt-in fixture suites.
jest.mock('../../src/navigation/MeasuredNavigationSurface', () =>
  require('../safeAreaMock').safeAreaMock(),
);
export {};
