// Keyboard transitions intentionally hide style and expose the reserved edges.
jest.mock('../MeasuredNavigationSurface', () =>
  require('./safeAreaEdgesMock').safeAreaEdgesMock(),
);
export {};
