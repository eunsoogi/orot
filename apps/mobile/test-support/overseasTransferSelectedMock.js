/* global afterEach, jest */

// Host app tests do not have the iOS SQLCipher bridge that stores the unified
// consent rows. Tests of another behavior start from a person who selected the
// overseas transfer row; what that row gates is tested with the real store.
jest.mock('../src/agent/execution/overseasTransferSelection', () => ({
  overseasTransferSelected: async () => true,
  overseasTransferStored: async () => true,
  selectOverseasTransfer: async () => {},
}));

// Nor do they have a Keychain that keeps the mark of an unfinished withdrawal. These marks
// outlive `finishConsentReset`, as the real ones outlive the process.
const mockWithdrawalMarks = new Set();
afterEach(() => mockWithdrawalMarks.clear());
jest.mock('../src/storage/withdrawalMarks', () => ({
  withdrawalMarks: {
    write: async withdrawal => {
      mockWithdrawalMarks.add(withdrawal);
    },
    clear: async withdrawal => {
      mockWithdrawalMarks.delete(withdrawal);
    },
  },
  withdrawalUnfinished: async withdrawal =>
    require('../src/agent/execution/consentRevision').isWithdrawalUnfinished(
      withdrawal,
    ) || mockWithdrawalMarks.has(withdrawal),
}));
