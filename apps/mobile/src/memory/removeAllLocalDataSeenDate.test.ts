import '../../test-support/mocks/localAndMemoryStorage';
import { resetGenericPassword } from '../storage/deviceKeychain';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../storage/secureDatabase';
import { removeAllLocalDataWithMemory } from './removeAllLocalDataWithMemory';

jest.mock('../storage/deviceKeychain', () =>
  require('../../test-support/keychainMock').resettableKeychainMock(),
);

test.each([
  ['removes', async () => true],
  ['tries to remove', async () => Promise.reject(new Error('locked'))],
])(
  'deleting everything %s only the last-seen date before it opens any record',
  async (_, remove) => {
    const reset = jest
      .mocked(resetGenericPassword)
      .mockReset()
      .mockImplementation(remove);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue({} as never);
    const opened = jest
      .mocked(openLocalStorage)
      .mockReset()
      .mockRejectedValue(new Error('synthetic open failure'));
    // The deletion's own outcome is unchanged by the Keychain result.
    await expect(removeAllLocalDataWithMemory()).rejects.toThrow(
      'synthetic open failure',
    );
    expect(reset.mock.calls).toEqual([
      [{ service: 'com.orot.mobile.stored-records-seen-date.v1' }],
    ]);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(reset.mock.invocationCallOrder[0]).toBeLessThan(
      opened.mock.invocationCallOrder[0]!,
    );
  },
);
