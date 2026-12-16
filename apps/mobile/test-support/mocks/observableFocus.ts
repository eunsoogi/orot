// Retain the navigator and expose a controllable focus witness.
jest.mock('@react-navigation/native', () =>
  require('../navigationMock').navigationMock(
    jest.fn(() => true),
    true,
  ),
);
export {};
