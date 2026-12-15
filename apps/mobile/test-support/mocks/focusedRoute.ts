// A hook-only host has no navigation container.
jest.mock('@react-navigation/native', () =>
  require('../navigationMock').navigationMock(),
);
export {};
