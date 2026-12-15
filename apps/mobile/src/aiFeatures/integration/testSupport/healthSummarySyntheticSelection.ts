import './mockHealthSummaryStorage';
import {
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { apple } from '../featureServiceFixtures';
jest.mock('react-native-keychain', () =>
  require('../../../../test-support/keychainMock').resettableKeychainMock(),
);

const service = 'com.orot.mobile.provider-selection.v1';
export function stockSelectionFixture() {
  let password: string | undefined = JSON.stringify({
    providerId: apple.provider.id,
    modelId: apple.modelId,
  });
  let loads = 0;
  jest.mocked(getGenericPassword).mockImplementation(async () => {
    loads++;
    return password
      ? {
          username: 'provider-selection',
          password,
          service,
          storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
        }
      : false;
  });
  jest.mocked(resetGenericPassword).mockImplementation(async () => {
    password = undefined;
    return true;
  });
  jest.mocked(setGenericPassword).mockImplementation(async (_name, value) => {
    password = value;
    return { service, storage: STORAGE_TYPE.AES_GCM_NO_AUTH };
  });
  return () => loads;
}
