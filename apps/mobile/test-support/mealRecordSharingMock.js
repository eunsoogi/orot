/* global beforeEach, jest */

// Host app tests do not have the iOS SQLCipher bridge that stores the meal record
// switch. Each test starts with it off, as a new installation does; tests of the switch
// itself read and write the real table.
const mockSharing = { value: 'off' };
beforeEach(() => {
  mockSharing.value = 'off';
});
jest.mock('../src/storage/mealRecordSharingStorage', () => ({
  ...jest.requireActual('../src/storage/mealRecordSharingStorage'),
  mealRecordSharingStore: {
    read: async () => mockSharing.value,
    write: async (on, stillValid = () => true) => {
      if (!stillValid()) throw new Error('Meal record sharing changed');
      mockSharing.value = on ? 'on' : 'off';
    },
  },
}));
