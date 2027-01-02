// A hook-only host has no navigation container.
jest.mock('@react-navigation/core', () =>
  require('../navigationMock').navigationMock(),
);
export {};
