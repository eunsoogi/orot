// Retain the navigator and expose a controllable focus witness.
jest.mock('@react-navigation/core', () =>
  require('../navigationMock').navigationMock(
    jest.fn(() => true),
    true,
  ),
);
export {};
