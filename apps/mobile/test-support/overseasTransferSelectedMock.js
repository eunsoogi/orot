/* global jest */

// Host app tests do not have the iOS SQLCipher bridge that stores the unified
// consent rows. Tests of another behavior start from a person who selected the
// overseas transfer row; what that row gates is tested with the real store.
jest.mock('../src/agent/execution/overseasTransferSelection', () => ({
  overseasTransferSelected: async () => true,
  selectOverseasTransfer: async () => {},
}));
