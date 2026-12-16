// Allow the real navigator to render without starting focused reads.
jest.mock('@react-navigation/native', () =>
  require('../navigationMock').navigationMock(() => false, true),
);
export {};
