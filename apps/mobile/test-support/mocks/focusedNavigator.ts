// Keep actual navigation exports available to a focused route.
jest.mock('@react-navigation/native', () =>
  require('../navigationMock').navigationMock(() => true, true),
);
export {};
