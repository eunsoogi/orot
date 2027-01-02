// Keep actual navigation exports available to a focused route.
jest.mock('@react-navigation/core', () =>
  require('../navigationMock').navigationMock(() => true, true),
);
export {};
