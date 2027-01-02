import { syntheticKeychain } from '../../../../test-support/keychainMock';

// Each Jest module registry has its own records. Resolve methods at call time
// so a test can replace a single operation after the provider has loaded.
export const mockKeychain = syntheticKeychain();
type Methods = typeof mockKeychain.module;
jest.mock('../../../storage/deviceKeychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: (...args: Parameters<Methods['getGenericPassword']>) =>
    mockKeychain.module.getGenericPassword(...args),
  setGenericPassword: (...args: Parameters<Methods['setGenericPassword']>) =>
    mockKeychain.module.setGenericPassword(...args),
  resetGenericPassword: (
    ...args: Parameters<Methods['resetGenericPassword']>
  ) => mockKeychain.module.resetGenericPassword(...args),
}));
