// Keep icons out of text-only view assertions.
jest.mock('../../src/layout/AppSymbol', () =>
  require('../appSymbolMock').appSymbolMock(),
);
export {};
